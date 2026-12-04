'use client';

// Watermelon UI "fluid-tabs" (registry.watermelon.sh/r/fluid-tabs.json), adapted for Tracewise:
// controlled value, optional icons, a per-instance pill id, ARIA roles and the teal-ink palette.

import { useId, type ReactNode, type FC } from 'react';
import { motion } from 'motion/react';
import { cn } from '@/lib/utils';

export interface TabItem {
  id: string;
  label: string;
  icon?: ReactNode;
}

interface FluidTabsProps {
  tabs: TabItem[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  className?: string;
}

export const FluidTabs: FC<FluidTabsProps> = ({ tabs, value, onChange, label, className }) => {
  const pillId = useId();

  return (
    <div role="tablist" aria-label={label} className={cn('relative flex items-center gap-1 rounded-md border border-line bg-surface p-1', className)}>
      {tabs.map((tab) => {
        const isActive = value === tab.id;
        return (
          <button
            key={tab.id}
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className="group relative rounded-[5px] px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-signal/50"
          >
            {isActive && (
              <motion.div
                layoutId={`fluid-pill-${pillId}`}
                transition={{ type: 'spring', stiffness: 280, damping: 25, mass: 0.8 }}
                className="absolute inset-0 rounded-[5px] border border-line bg-raised"
              />
            )}
            <motion.div
              transition={{ duration: 0.3, ease: 'easeOut' }}
              animate={{ filter: isActive ? ['blur(0px)', 'blur(3px)', 'blur(0px)'] : 'blur(0px)' }}
              className={cn(
                'relative z-10 flex items-center gap-1.5 transition-colors duration-200',
                isActive ? 'text-fg' : 'text-muted group-hover:text-fg',
              )}
            >
              {tab.icon && (
                <motion.span
                  animate={{ scale: isActive ? 1.06 : 1 }}
                  transition={{ scale: { type: 'spring', stiffness: 300, damping: 15 } }}
                  className="flex shrink-0 items-center"
                >
                  {tab.icon}
                </motion.span>
              )}
              <span className="whitespace-nowrap">{tab.label}</span>
            </motion.div>
          </button>
        );
      })}
    </div>
  );
};
