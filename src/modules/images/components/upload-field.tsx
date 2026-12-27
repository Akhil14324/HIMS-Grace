export const UploadField = ({ label, hint, accept = "image/png,image/jpeg" }: { label: string; hint: string; accept?: string }) => (
  <label className="flex flex-col gap-1 text-sm font-medium">{label}
    <input type="file" name="file" required accept={accept} className="font-normal file:mr-2 file:rounded-md file:border file:bg-background file:px-2 file:py-1" />
    <span className="text-xs font-normal text-muted-foreground">{hint}</span>
  </label>
);
