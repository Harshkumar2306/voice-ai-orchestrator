import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

/**
 * Custom accessible dropdown menu matching the Acoustic Telemetry design system.
 * Avoids OS/Chromium native <select> shadow arrow and vertical-alignment quirks.
 */
export default function SelectMenu({
  value,
  onChange,
  options = [],
  placeholder = 'Select...',
  icon: LeftIcon = null,
  iconClassName = 'v-text-muted',
  className = '',
  buttonClassName = '',
  align = 'left',
  ariaLabel = 'Select option',
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const selectedOption = options.find((opt) => opt.value === value);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        className={`w-full flex items-center justify-between gap-2 v-input rounded-xl px-3 h-9 text-xs font-semibold cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/25 transition-colors ${buttonClassName}`}
      >
        <span className="flex items-center gap-2 min-w-0">
          {LeftIcon && <LeftIcon className={`w-4 h-4 shrink-0 ${iconClassName}`} />}
          <span className={`truncate ${selectedOption ? 'v-text-primary' : 'v-text-muted'}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 v-text-muted shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className={`absolute z-50 mt-1.5 min-w-full w-max max-w-[260px] rounded-xl v-surface-elevated p-1 shadow-xl animate-fade-in max-h-60 overflow-y-auto custom-scrollbar ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange?.(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-xs text-left transition-colors ${
                  isSelected
                    ? 'bg-blue-500/12 text-blue-600 font-semibold'
                    : 'v-text-secondary v-row-hover font-medium'
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {isSelected && <Check className="w-3.5 h-3.5 text-blue-500 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
