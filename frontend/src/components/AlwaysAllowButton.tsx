import type React from 'react';
import { Shield, Square } from 'lucide-react';

interface AlwaysAllowButtonProps {
  isEnabled: boolean;
  onToggle: () => void;
  onStop?: (signalName: string) => void;
}

export function AlwaysAllowButton({ isEnabled, onToggle, onStop }: AlwaysAllowButtonProps) {
  const buttonClass = isEnabled
    ? 'bg-red-600 hover:bg-red-500 text-white'
    : 'bg-gray-700 hover:bg-gray-600 text-white';

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={onToggle}
        className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-2 transition-all ${buttonClass}`}
        aria-label={isEnabled ? "Disable Always Allow mode" : "Enable Always Allow mode"}
      >
        <Shield size={14} />
        {isEnabled ? 'Always Allow: ON' : 'Always Allow'}
      </button>
      
      {onStop && (
        <button
          onClick={() => onStop('SIGTERM')}
          className="p-1.5 rounded-md text-xs bg-yellow-700 hover:bg-yellow-600 text-white transition-all"
          aria-label="Stop current action"
          title="Stop running action"
        >
          <Square size={14} />
        </button>
      )}
    </div>
  );
}
