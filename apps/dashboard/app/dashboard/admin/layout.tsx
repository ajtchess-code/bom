import AdminNavigation, { AdminHeader } from "@/components/AdminNavigation";
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="adminWorkspace">
      <AdminNavigation />
      <div className="adminSectionContent">
        <AdminHeader />
        {children}
      </div>
    </div>
  );
}
