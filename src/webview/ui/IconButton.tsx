import React from 'react';
import { Tooltip } from './Tooltip';

interface IconButtonProps {
  icon: React.ReactNode;
  /**
   * Text shown on hover. Leave it out when the icon speaks for itself
   * (a close cross): the button then only gets `label` for screen readers.
   */
  tooltip?: string;
  /** Accessible name; defaults to the tooltip. */
  label?: string;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  tooltipPosition?: 'top' | 'bottom' | 'left' | 'right';
  children?: React.ReactNode;
}

export function IconButton({ 
  icon, 
  tooltip, 
  label,
  onClick, 
  disabled = false, 
  className = '',
  tooltipPosition = 'top',
  children,
}: IconButtonProps) {
  const button = (
    <button 
      className={`btn btn-surface icon-btn icon-only ${className}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label ?? tooltip}
    >
      {icon}
      {children}
    </button>
  );
  if (!tooltip) {
    return button;
  }
  return (
    <Tooltip content={tooltip} position={tooltipPosition}>
      {button}
    </Tooltip>
  );
}
