export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-sm">
        <p className="mb-4 text-center text-sm text-muted-foreground">
          HIMS · Development build. Do not enter real patient information.
        </p>
        {children}
      </div>
    </main>
  );
}
