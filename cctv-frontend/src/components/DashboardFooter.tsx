export const DashboardFooter = () => (
  <footer className="w-full shrink-0 border-t border-line bg-surface px-6 py-3">
    <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-1 text-[10px] text-muted-foreground sm:flex-row">
      <span>&copy; {new Date().getFullYear()} ALTREX. All rights reserved.</span>
      <span className="font-mono uppercase tracking-widest">CCTV Monitoring Dashboard</span>
    </div>
  </footer>
);
