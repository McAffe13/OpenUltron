import { useCallback, useState } from 'react';
import { useAppStore } from './store';
import type { LogEntry } from '../types';
import { authHeaders } from './api';
import { hub } from './phone';

export function useAlwaysAllowModal() {
  const alwaysAllowEnabled = useAppStore((state) => state.alwaysAllowEnabled);
  const setAlwaysAllowEnabled = useAppStore((state) => state.setAlwaysAllowEnabled);
  const addLogEntry = useAppStore((state) => state.addLogEntry);

  const [showModal, setShowModal] = useState(false);

  const openModal = useCallback(() => {
    setShowModal(true);
  }, []);

  const closeModal = useCallback(() => {
    setShowModal(false);
  }, []);

  const enableAlwaysAllow = useCallback(async () => {
    const entry: LogEntry = { 
      timestamp: Date.now(), 
      level: 'info', 
      category: 'always_allow', 
      message: 'Always Allow mode enabled' 
    };
    
    // Call backend to enable Always Allow mode
    try {
      fetch(`${hub()}/v1/ultron/alwaysallow?on=1`, { 
        method: 'POST', 
        headers: authHeaders(),
        body: JSON.stringify({})
      }).then(() => undefined).catch(() => undefined);
    } catch (e) {
      console.warn('Could not enable Always Allow mode on backend:', e);
    }
    
    setAlwaysAllowEnabled(true);
    addLogEntry(entry);
    
    closeModal();
  }, [setAlwaysAllowEnabled, addLogEntry, closeModal]);

  const disableAlwaysAllow = useCallback(async () => {
    const entry: LogEntry = { 
      timestamp: Date.now(), 
      level: 'info', 
      category: 'always_allow', 
      message: 'Always Allow mode disabled' 
    };
    
    // Call backend to disable Always Allow mode
    try {
      fetch(`${hub()}/v1/ultron/alwaysallow`, { 
        method: 'DELETE', 
        headers: authHeaders(),
        body: JSON.stringify({})
      }).then(() => undefined).catch(() => undefined);
    } catch (e) {
      console.warn('Could not disable Always Allow mode on backend:', e);
    }
    
    setAlwaysAllowEnabled(false);
    addLogEntry(entry);
  }, [setAlwaysAllowEnabled, addLogEntry]);

  return {
    showModal,
    setShowModal,
    openModal,
    closeModal,
    enableAlwaysAllow,
    disableAlwaysAllow,
    isEnabled: alwaysAllowEnabled,
  };
}
