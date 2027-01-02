/** A rule across the auth card with a label on it ("or"). */
export function AuthDivider({ label }: { label: string }) {
  return (
    <div className="relative my-1">
      <div className="absolute inset-0 flex items-center">
        <div className="w-full border-t border-border" />
      </div>
      <div className="relative flex justify-center text-xs">
        <span className="bg-bg-raised px-3 font-mono font-bold uppercase text-text-muted">{label}</span>
      </div>
    </div>
  );
}
