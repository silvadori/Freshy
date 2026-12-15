import type { StorageLocation } from '../types/freshy.ts';

export const STORAGE_THEME: Record<
  StorageLocation,
  { label: string; iconColor: string; bgColor: string }
> = {
  refrigerator: {
    label: 'Réfrigérateur',
    iconColor: '#2E7D5B',
    bgColor: '#E4EEE7',
  },
  freezer: {
    label: 'Congélateur',
    iconColor: '#3B82B6',
    bgColor: '#E3ECF4',
  },
  pantry: {
    label: 'Placard',
    iconColor: '#E09F24',
    bgColor: '#FBF0D9',
  },
};

interface StorageIconProps {
  location: StorageLocation;
  className?: string;
}

export function StorageIcon({ location, className = 'w-5 h-5' }: StorageIconProps) {
  if (location === 'refrigerator') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        className={className}
        aria-hidden="true"
      >
        <rect x="6" y="3" width="12" height="18" rx="2.5" fill="currentColor" />
        <path d="M6 10H18" stroke="#FFFFFF" strokeWidth="1.6" />
        <path
          d="M8.5 6.2V7.8M8.5 12.2V14.8"
          stroke="#FFFFFF"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (location === 'freezer') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <line x1="12" y1="2.5" x2="12" y2="21.5" />
        <line x1="3.8" y1="7.25" x2="20.2" y2="16.75" />
        <line x1="20.2" y1="7.25" x2="3.8" y2="16.75" />
        <polyline points="9.5 4.5 12 7 14.5 4.5" />
        <polyline points="9.5 19.5 12 17 14.5 19.5" />
        <polyline points="4.8 10.4 7.7 9.5 6.8 6.6" />
        <polyline points="17.2 17.4 16.3 14.5 19.2 13.6" />
        <polyline points="19.2 10.4 16.3 9.5 17.2 6.6" />
        <polyline points="6.8 17.4 7.7 14.5 4.8 13.6" />
      </svg>
    );
  }

  // Placard (double-door cupboard cabinet with handles and short legs)
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect x="5" y="4" width="14" height="15" rx="2.5" fill="currentColor" />
      <path d="M12 4.5V18.5" stroke="#FFFFFF" strokeWidth="1.5" />
      <circle cx="9.8" cy="11.5" r="0.9" fill="#FFFFFF" />
      <circle cx="14.2" cy="11.5" r="0.9" fill="#FFFFFF" />
      <path
        d="M7.5 19V21M16.5 19V21"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function StorageIconBadge({
  location,
  size = 'md',
}: {
  location: StorageLocation;
  size?: 'sm' | 'md';
}) {
  const theme = STORAGE_THEME[location];
  const boxClass = size === 'sm' ? 'h-8 w-8 rounded-lg' : 'h-11 w-11 rounded-2xl';
  const iconClass = size === 'sm' ? 'w-4 h-4' : 'w-6 h-6';

  return (
    <div
      className={`flex items-center justify-center shrink-0 ${boxClass}`}
      style={{ backgroundColor: theme.bgColor, color: theme.iconColor }}
    >
      <StorageIcon location={location} className={iconClass} />
    </div>
  );
}
