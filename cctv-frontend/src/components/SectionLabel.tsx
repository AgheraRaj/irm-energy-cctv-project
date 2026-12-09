export const SectionLabel = ({ children }: { children: React.ReactNode }) => {
  return (
    <div className="px-4 py-2 border-b border-line bg-surface-raised">
      <span className="text-[10px] font-bold tracking-widest text-muted-foreground uppercase">
        {children}
      </span>
    </div>
  );
};
