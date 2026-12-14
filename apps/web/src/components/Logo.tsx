export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-serif text-xl font-semibold tracking-tight ${className}`}>
      <svg aria-hidden viewBox="0 0 64 64" className="size-8">
        <rect width="64" height="64" rx="14" fill="#1f4d2b" />
        <path d="M32 10c-9 8-14 15-14 22 0 7 5 11 11 11v11h6V43c6 0 11-4 11-11 0-7-5-14-14-22z" fill="#f4efe3" />
        <path d="M32 43V24" stroke="#1f4d2b" strokeWidth="3" strokeLinecap="round" />
      </svg>
      Plant Me a Tree
    </span>
  );
}
