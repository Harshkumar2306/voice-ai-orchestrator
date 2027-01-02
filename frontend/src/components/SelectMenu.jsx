import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

/**
 * Custom accessible dropdown menu rendered in a body portal so it is never
 * clipped by overflow containers or trapped behind backdrop-filter stacking contexts.
 */
export default function SelectMenu({
  value,
  onChange,
  options = [],
  placeholder = 'Select...',
  emptyMessage = 'No options available',
  icon: LeftIcon = null,
  iconClassName = 'v-text-muted',
  className = '',
  buttonClassName = '',
  align = 'left',
  ariaLabel = 'Select option',
}) {
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState(null);
  const containerRef = useRef(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);

  const updatePosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const gap = 6;
    const margin = 12;
    const maxMenuHeight = 240;
    const minWidth = Math.max(rect.width, 160);
    const maxWidth = Math.min(280, window.innerWidth - margin * 2);
    const width = Math.min(minWidth, maxWidth);

    let left = align === 'right' ? rect.right - width : rect.left;
    if (left + width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - margin - width);
    }
    if (left < margin) {
      left = margin;
    }

    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openUpward = spaceBelow < 160 && spaceAbove > spaceBelow;

    if (openUpward) {
      setMenuStyle({
        position: 'fixed',
        left: `${Math.round(left)}px`,
        bottom: `${Math.round(window.innerHeight - rect.top + gap)}px`,
        minWidth: `${Math.round(rect.width)}px`,
        maxWidth: `${Math.round(maxWidth)}px`,
        maxHeight: `${Math.max(100, Math.min(maxMenuHeight, spaceAbove - gap))}px`,
      });
    } else {
      setMenuStyle({
        position: 'fixed',
        left: `${Math.round(left)}px`,
        top: `${Math.round(rect.bottom + gap)}px`,
        minWidth: `${Math.round(rect.width)}px`,
        maxWidth: `${Math.round(maxWidth)}px`,
        maxHeight: `${Math.max(100, Math.min(maxMenuHeight, spaceBelow - gap))}px`,
      });
    }
  }, [align]);

  useEffect(() => {
    if (!open) return undefined;
    const raf = requestAnimationFrame(updatePosition);

    const handleOutside = (e) => {
      if (
        containerRef.current?.contains(e.target) ||
        menuRef.current?.contains(e.target)
      ) {
        return;
      }
      setOpen(false);
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleReposition = (e) => {
      if (menuRef.current?.contains(e.target)) return;
      updatePosition();
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, updatePosition]);

  const selectedOption = options.find((opt) => opt.value === value);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          if (!open) updatePosition();
          setOpen((prev) => !prev);
        }}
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

      {open &&
        menuStyle &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={menuStyle}
            className="z-[9990] rounded-xl v-surface-elevated p-1.5 shadow-2xl border v-border animate-fade-in overflow-y-auto custom-scrollbar"
          >
            {options.length === 0 ? (
              <div className="px-3 py-2.5 text-xs v-text-muted text-center">
                {emptyMessage}
              </div>
            ) : (
              options.map((opt) => {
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
              })
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
