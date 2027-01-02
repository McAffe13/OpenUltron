import React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface AlwaysAllowModalProps {
  isOpen: boolean;
  onClose: () => void;
  onEnable: () => void;
}

export function AlwaysAllowModal({ isOpen, onClose, onEnable }: AlwaysAllowModalProps) {
  // Close modal on Escape key
  React.useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Only close the popup: the page's own Escape would leave the Ultron window.
        e.stopImmediatePropagation();
        onClose();
      }
    };
    if (isOpen) {
      window.addEventListener('keydown', handleEsc, true);
      return () => window.removeEventListener('keydown', handleEsc, true);
    }
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div className="bg-gray-900 border border-gray-700 rounded-lg shadow-xl p-6 max-w-md w-full mx-4 animate-in fade-in zoom-in duration-200">
        <div className="flex justify-between items-start mb-4">
          <h2 className="text-xl font-bold text-white">Enable Always Allow?</h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white transition-colors"
            aria-label="Close modal"
          >
            <X size={20} />
          </button>
        </div>

        <div className="space-y-3 mb-6">
          <p className="text-yellow-400 text-sm leading-relaxed">
            Ultron will be able to do <strong>EVERYTHING</strong> without asking you, including:
          </p>
          <ul className="list-disc list-inside text-yellow-300/80 text-xs space-y-1">
            <li>Deleting or changing files</li>
            <li>Running system commands</li>
            <li>Installing software</li>
            <li>Sending data to external services</li>
          </ul>
          <p className="text-red-400 text-sm">
            Mistakes may be impossible to undo. Please ensure you fully understand the implications before enabling this mode.
          </p>
        </div>

        <div className="flex gap-3">
          <button
            autoFocus
            onClick={onClose}
            className="flex-1 px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-md transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={onEnable}
            className="flex-1 px-4 py-2 bg-red-600 hover:bg-red-500 text-white font-semibold rounded-md transition-colors"
          >
            Yes, enable
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
