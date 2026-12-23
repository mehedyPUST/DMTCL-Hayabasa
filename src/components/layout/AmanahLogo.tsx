interface AmanahLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'mark' | 'lockup';
  className?: string;
  decorative?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<AmanahLogoProps['size']>, string> = {
  xs: 'w-7 h-7 rounded-lg',
  sm: 'w-8 h-8 rounded-lg',
  md: 'w-12 h-12 rounded-2xl',
  lg: 'w-16 h-16 rounded-2xl',
  xl: 'w-24 h-24 rounded-3xl',
};

export function AmanahLogo({
  size = 'sm',
  variant = 'mark',
  className = '',
  decorative = false,
}: AmanahLogoProps) {
  const src = variant === 'lockup' ? '/brand-lockup.png?v=jiran' : '/brand-logo.png?v=jiran';
  return (
    <span
      className={`inline-flex items-center justify-center overflow-hidden bg-[#05764A] shadow-xs shrink-0 select-none ${SIZE_CLASSES[size]} ${className}`}
    >
      <img
        src={src}
        alt={decorative ? '' : 'Jiran (جيران)'}
        aria-hidden={decorative || undefined}
        referrerPolicy="no-referrer"
        className="w-full h-full object-contain"
      />
    </span>
  );
}

const LOADING_FRAME_RADIUS: Record<'md' | 'lg' | 'xl', { outer: string; glow: string }> = {
  md: {
    outer: 'p-[2px] rounded-[18px]',
    glow: '-inset-1.5 rounded-[22px]',
  },
  lg: {
    outer: 'p-[2.5px] rounded-[18.5px]',
    glow: '-inset-2 rounded-[24px]',
  },
  xl: {
    outer: 'p-[2.5px] rounded-[26.5px]',
    glow: '-inset-3 rounded-[34px]',
  },
};

export function AmanahLoadingLogo({
  size = 'xl',
  variant = 'mark',
  className = '',
  decorative = false,
}: {
  size?: 'md' | 'lg' | 'xl';
  variant?: 'mark' | 'lockup';
  className?: string;
  decorative?: boolean;
}) {
  const frame = LOADING_FRAME_RADIUS[size];
  return (
    <div className={`relative inline-flex items-center justify-center ${className}`}>
      <span
        aria-hidden="true"
        className={`absolute ${frame.glow} bg-gradient-to-tr from-emerald-600/14 via-emerald-500/10 to-emerald-400/14 dark:from-emerald-500/16 dark:via-emerald-400/10 dark:to-[#00ED64]/16 blur-xl pointer-events-none`}
      />
      <div
        className={`relative inline-flex items-center justify-center overflow-hidden bg-emerald-600/12 dark:bg-emerald-400/14 ring-1 ring-emerald-700/12 dark:ring-white/12 shadow-[0_18px_38px_-18px_rgba(4,120,87,0.42)] dark:shadow-[0_18px_40px_-16px_rgba(0,0,0,0.65)] ${frame.outer}`}
      >
        <span
          aria-hidden="true"
          className="absolute inset-[-65%] amanah-logo-orbit-sweep pointer-events-none"
        />
        <AmanahLogo
          size={size}
          variant={variant}
          decorative={decorative}
          className="relative shadow-none ring-0"
        />
      </div>
    </div>
  );
}
