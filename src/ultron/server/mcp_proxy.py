"""FastAPI router for MCP (Model Context Protocol) proxy endpoints."""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import secrets
import urllib.request
from typing import Any, Dict, Optional, TypedDict

from fastapi import HTTPException, Request, Response
from pydantic import BaseModel


logger = logging.getLogger(__name__)


class McpProxyBody(BaseModel):
    serverUrl: str
    method: str
    params: Optional[Dict[str, Any]] = {}
    requestId: Optional[str] = None
    sessionId: Optional[str] = None
    authToken: Optional[str] = None


class McpOauthDiscoverRequest(BaseModel):
    serverUrl: str


class McpOauthRegisterRequest(BaseModel):
    registrationEndpoint: str
    redirectUri: str
    clientName: str


class McpOauthTokenRequest(BaseModel):
    tokenEndpoint: str
    code: str
    codeVerifier: str
    clientId: str
    redirectUri: str


class McpProxyResponseDict(TypedDict, total=False):
    status: int
    body: Any
    sessionId: Optional[str]
    contentType: str


def _fetch_with_retry(url: str, **kwargs) -> urllib.request.Request:
    """Create a request with retry headers for MCP servers."""
    request = urllib.request.Request(
        url,
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        },
    )
    return request


def _proxy_mcp_request(server_url: str, method: str, body_json: str, session_id: Optional[str], auth_token: Optional[str]) -> McpProxyResponseDict:
    """Forward a JSON-RPC request to the MCP server."""
    try:
        headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
        if auth_token:
            headers["Authorization"] = f"Bearer {auth_token}"
        if session_id:
            headers["Mcp-Session-Id"] = session_id
        
        with urllib.request.urlopen(
            server_url,
            data=body_json.encode("utf-8"),
            headers=headers,
            timeout=30,
        ) as response:
            status = response.status
            content_type = response.headers.get("content-type", "application/json")
            raw_body = response.read().decode("utf-8")
            
            return {
                "status": status,
                "body": json.loads(raw_body) if raw_body.strip() else None,
                "sessionId": session_id or response.headers.get("Mcp-Session-Id", None),
                "contentType": content_type,
            }
    except urllib.error.HTTPError as e:
        error_body = ""
        try:
            error_body = e.read().decode("utf-8")[:500]
        except Exception:
            pass
        
        return {
            "status": e.code,
            "body": f"HTTP {e.code} {e.reason}{error_body and ' — ' + error_body[:200]}" if e.code != 401 else None,
            "sessionId": session_id or e.headers.get("Mcp-Session-Id", None),
        }
    except Exception as e:
        logger.warning("MCP proxy failed: %s", str(e))
        raise HTTPException(status_code=502, detail=f"Proxy failed: {str(e)}")


async def mcp_proxy(request: Request, body: McpProxyBody) -> Response:
    """Handle MCP JSON-RPC requests via same-origin proxy."""
    try:
        result = _proxy_mcp_request(
            server_url=body.serverUrl,
            method=body.method,
            body_json=json.dumps(body.params) if body.method == "initialize" else json.dumps({}),
            session_id=body.sessionId,
            auth_token=body.authToken,
        )
        
        return Response(
            content=json.dumps(result["body"]) if result["body"] else "{}",
            status_code=result["status"],
            media_type=result.get("contentType", "application/json"),
            headers={"X-Mcp-Status": str(result.get("status"))},
        )
    except HTTPException:
        raise


async def mcp_oauth_discover(request: Request, body: McpOauthDiscoverRequest) -> Response:
    """Discover OAuth metadata endpoint from MCP server."""
    try:
        # Try to discover OAuth endpoints by checking 401 response for WWW-Authenticate
        req = urllib.request.Request(
            body.serverUrl,
            data=json.dumps({
                "jsonrpc": "2.0",
                "id": "discover-" + secrets.token_hex(8),
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "capabilities": {},
                    "clientInfo": {"name": "OpenUltron", "version": "1.0.0"},
                },
            }).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
            },
        )
        
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                # Server responded OK - no OAuth discovery needed
                return Response(
                    content=json.dumps({"authorization_endpoint": None, "token_endpoint": None, "scopes_supported": []}),
                    media_type="application/json",
                )
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                www_auth = e.headers.get("WWW-Authenticate", "")
                
                # Check for OAuth URL patterns
                auth_url = None
                
                # Parse WWW-Authenticate header
                if "authorization_endpoint=" in www_auth.lower():
                    start = www_auth.lower().find("authorization_endpoint=") + len("authorization_endpoint=")
                    end = www_auth.find('"', start)
                    if end > start:
                        auth_url = www_auth[start:end].strip('" ')
                elif "location" in e.headers:
                    # Some OAuth servers redirect to login page
                    location = e.headers.get("Location", "")
                    if "oauth" in location.lower() or "authorize" in location.lower():
                        auth_url = location
                
                return Response(
                    content=json.dumps({
                        "authorization_endpoint": auth_url,
                        "token_endpoint": None,  # Will be discovered after registration
                        "scopes_supported": [],
                        "error": f"Requires OAuth: {e.reason}",
                    }),
                    media_type="application/json",
                )
            else:
                raise HTTPException(status_code=e.code, detail=str(e))
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Discovery failed: {str(e)}")
    except Exception as e:
        logger.exception("OAuth discovery error")
        raise HTTPException(status_code=503, detail="Service temporarily unavailable")


async def mcp_oauth_register(request: Request, body: McpOauthRegisterRequest) -> Response:
    """Perform Dynamic Client Registration."""
    try:
        client_info = {
            "client_name": body.clientName,
            "redirect_uris": [body.redirectUri],
            "application_type": "web",
            "grant_types": ["authorization_code"],
            "toc": True,  # Terms of service required
        }
        
        registration_data = json.dumps(client_info).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        
        req = urllib.request.Request(
            body.registrationEndpoint,
            data=registration_data,
            headers=headers,
        )
        
        with urllib.request.urlopen(req, timeout=30) as resp:
            client_data = json.loads(resp.read().decode("utf-8"))
            
            return Response(
                content=json.dumps({
                    "client_id": client_data.get("client_id"),
                    "client_secret": client_data.get("client_secret"),
                    "registration_endpoint": body.registrationEndpoint,
                }),
                media_type="application/json",
            )
    except urllib.error.HTTPError as e:
        error_body = ""
        try:
            error_body = e.read().decode("utf-8")[:300]
        except Exception:
            pass
        
        raise HTTPException(
            status_code=e.code,
            detail=f"Registration failed: {error_body}",
        )
    except Exception as e:
        logger.exception("Client registration failed")
        raise HTTPException(status_code=502, detail=f"Registration failed: {str(e)}")


async def mcp_oauth_token(request: Request, body: McpOauthTokenRequest) -> Response:
    """Exchange authorization code for access token using PKCE."""
    try:
        # Generate code challenge from verifier (SHA-256)
        sha256_hash = hashlib.sha256(body.codeVerifier.encode()).digest()
        code_challenge = base64.urlsafe_b64encode(sha256_hash).rstrip(b"=").decode("ascii")
        
        token_data = {
            "grant_type": "authorization_code",
            "code": body.code,
            "redirect_uri": body.redirectUri,
            "client_id": body.clientId,
            "code_verifier": body.codeVerifier,
            "code_challenge": code_challenge,  # Some OAuth servers require this even if not using S256
        }
        
        token_req = json.dumps(token_data).encode("utf-8")
        headers = {
            "Content-Type": "application/x-www-form-urlencoded",
            "Accept": "application/json",
        }
        
        req = urllib.request.Request(
            body.tokenEndpoint,
            data=token_req,
            headers=headers,
        )
        
        with urllib.request.urlopen(req, timeout=30) as resp:
            token_response = json.loads(resp.read().decode("utf-8"))
            
            return Response(
                content=json.dumps({
                    "access_token": token_response.get("access_token"),
                    "refresh_token": token_response.get("refresh_token"),
                    "expires_in": int(token_response.get("expires_in", 3600)),
                    "token_type": token_response.get("token_type", "Bearer"),
                }),
                media_type="application/json",
            )
    except urllib.error.HTTPError as e:
        error_body = ""
        try:
            error_body = e.read().decode("utf-8")[:300]
        except Exception:
            pass
        
        raise HTTPException(
            status_code=e.code,
            detail=f"Token exchange failed: {error_body}",
        )
    except Exception as e:
        logger.exception("Token exchange failed")
        raise HTTPException(status_code=502, detail=f"Token exchange failed: {str(e)}")


from fastapi import FastAPI

mcp_router = FastAPI(prefix="/api/mcp", title="MCP Router")
mcp_router.include_router([
    mcp_proxy,
    mcp_oauth_discover,
    mcp_oauth_register,
    mcp_oauth_token,
])
