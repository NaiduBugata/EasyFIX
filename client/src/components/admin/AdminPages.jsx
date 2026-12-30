// Routes each Admin navigation page to its restructured component. Overview stays on AdminDashboard.
import AdminOperations from "./AdminOperations";
import AdminBookings from "./AdminBookings";
import AdminAgents from "./AdminAgents";
import AdminWorkers from "./AdminWorkers";
import { AdminCustomers, AdminSkills, AdminVerification } from "./AdminPeople";
import { AdminAllocations } from "./AdminCoverage";
import Regions from "./Regions";
import SuperOverview from "../super/SuperOverview";
import Administrators from "../super/Administrators";
import Pricing from "../super/Pricing";
import FinanceOverview from "../super/FinanceOverview";
import Monitoring from "../super/Monitoring";
import { AdminCategories, AdminProfessions, AdminServices } from "./AdminCatalog";
import { ServiceLocations } from "./ServiceLocations";
import { AdminCommissions, AdminDisputes, AdminEarnings, AdminInvoices, AdminReports, AdminSettlements, AdminTransactions } from "./AdminFinance";
import { AdminAudit, AdminProfile, AdminSettings } from "./AdminSystem";

const PAGES = {
  Operations: AdminOperations,
  Bookings: AdminBookings,
  Agents: AdminAgents,
  Workers: AdminWorkers,
  Customers: AdminCustomers,
  Verification: AdminVerification,
  "Worker Allocations": AdminAllocations,
  Skills: AdminSkills,
  Categories: AdminCategories,
  Services: AdminServices,
  Professions: AdminProfessions,
  Pricing,
  Overview: SuperOverview,
  Administrators,
  Finance: FinanceOverview,
  Monitoring,
  Coverage: ServiceLocations,
  Regions,
  Transactions: AdminTransactions,
  Earnings: AdminEarnings,
  Invoices: AdminInvoices,
  Settlements: AdminSettlements,
  Commissions: AdminCommissions,
  Disputes: AdminDisputes,
  Reports: AdminReports,
  Audit: AdminAudit,
  Settings: AdminSettings,
  Profile: AdminProfile,
};

export default function AdminPage({ page, ...props }) {
  const Page = PAGES[page];
  return Page ? (
    <div className="ef-page" key={page}>
      <Page {...props} />
    </div>
  ) : null;
}
