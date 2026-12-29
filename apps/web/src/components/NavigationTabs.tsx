import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';

export interface NavigationTabItem<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  badge?: ReactNode;
  href?: string;
  disabled?: boolean;
}

interface NavigationTabsProps<T extends string> {
  items: readonly NavigationTabItem<T>[];
  activeId: T;
  onSelect: (id: T) => void;
  ariaLabel: string;
  className?: string;
  orientation?: 'horizontal' | 'vertical';
}

export function NavigationTabs<T extends string>({
  items,
  activeId,
  onSelect,
  ariaLabel,
  className = '',
  orientation = 'horizontal',
}: NavigationTabsProps<T>) {
  const navRef = useRef<HTMLElement>(null);
  const itemRefs = useRef(new Map<T, HTMLElement>());

  useEffect(() => {
    if (orientation !== 'horizontal') return;

    const container = navRef.current;
    const activeItem = itemRefs.current.get(activeId);
    if (!container || !activeItem || container.scrollWidth <= container.clientWidth) return;

    const itemStart = activeItem.offsetLeft;
    const itemEnd = itemStart + activeItem.offsetWidth;
    const visibleStart = container.scrollLeft;
    const visibleEnd = visibleStart + container.clientWidth;

    if (itemStart < visibleStart) {
      container.scrollTo({ left: itemStart, behavior: 'auto' });
    } else if (itemEnd > visibleEnd) {
      container.scrollTo({ left: itemEnd - container.clientWidth, behavior: 'auto' });
    }
  }, [activeId, orientation]);

  const classes = ['navigation-tab-nav', className].filter(Boolean).join(' ');

  return (
    <nav ref={navRef} className={classes} aria-label={ariaLabel}>
      <div className={`navigation-tabs navigation-tabs-${orientation}`}>
        {items.map((item) => {
          const isActive = item.id === activeId;
          const commonProps = {
            className: `navigation-tab ${isActive ? 'active' : ''}`,
            'aria-current': isActive ? ('page' as const) : undefined,
            'aria-label': item.label,
            title: item.label,
            ref: (element: HTMLElement | null) => {
              if (element) itemRefs.current.set(item.id, element);
              else itemRefs.current.delete(item.id);
            },
          };

          const content = (
            <>
              {item.icon}
              <span className="navigation-tab-label">{item.label}</span>
              {item.badge !== undefined ? <span className="count-badge">{item.badge}</span> : null}
            </>
          );

          if (item.href) {
            return (
              <a
                {...commonProps}
                key={item.id}
                href={item.href}
                aria-disabled={item.disabled || undefined}
                tabIndex={item.disabled ? -1 : undefined}
                onClick={(event: MouseEvent<HTMLAnchorElement>) => {
                  if (item.disabled) {
                    event.preventDefault();
                    return;
                  }
                  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                    return;
                  }
                  event.preventDefault();
                  onSelect(item.id);
                }}
              >
                {content}
              </a>
            );
          }

          return (
            <button
              {...commonProps}
              key={item.id}
              type="button"
              disabled={item.disabled}
              onClick={() => onSelect(item.id)}
            >
              {content}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
