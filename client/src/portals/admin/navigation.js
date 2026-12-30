import { adminBase, may } from "../../services/portal";
import { SUPER_NAVIGATION } from "../super-admin/navigation";
// The Admin sidebar: parents and their children. A child is a page, or a page with a filter in its address.
import { BookOpen, ChartColumn, ClipboardList, HardHat, LayoutDashboard, MapPinned, Settings, UserCog, Users, Wallet } from "lucide-react";

const item = (label, page, query = {}) => ({ label, page, query });

const ADMIN_NAVIGATION = [
  { label: "Dashboard", page: "Overview", icon: LayoutDashboard },
  {
    label: "Agents", icon: UserCog, needs: "agents",
    items: [
      item("All Agents", "Agents"),
      item("Add Agent", "Agents", { add: "1" }),
      item("Agent Allocations", "Worker Allocations"),
      item("Agent Workload", "Worker Allocations", { tab: "workload" }),
      item("Locality Assignments", "Worker Allocations", { tab: "localities" }),
    ],
  },
  {
    label: "Workers", icon: HardHat, needs: "workers",
    items: [
      item("All Workers", "Workers"),
      item("Pending Verification", "Verification"),
      item("Approved", "Workers", { show: "approved" }),
      item("Rejected", "Workers", { show: "rejected" }),
      item("Online", "Workers", { availability: "Online" }),
      item("Suspended", "Workers", { account: "Suspended" }),
      item("Skill Requests", "Skills"),
      item("Worker Allocations", "Worker Allocations", { tab: "applications" }),
    ],
  },
  {
    label: "Customers", icon: Users, needs: "customers",
    items: [item("All Customers", "Customers"), item("Active", "Customers", { status: "Active" }), item("Suspended", "Customers", { status: "Suspended" })],
  },
  {
    label: "Bookings", icon: ClipboardList, needs: "bookings",
    items: [
      item("All Bookings", "Bookings"),
      item("Live Operations", "Operations"),
      ...["Pending", "Scheduled", "In Progress", "Completed", "Cancelled"].map((x) => item(x, "Bookings", { stage: x })),
      { ...item("Disputes", "Disputes"), needs: "disputes" },
    ],
  },
  {
    label: "Pricing", page: "Pricing", icon: BookOpen,
  },
  {
    label: "Service Locations", icon: MapPinned,
    items: [
      item("Cities, Towns & Villages", "Regions"),
      item("All Locations", "Coverage"),
      item("Active Locations", "Coverage", { status: "Active" }),
      item("Inactive Locations", "Coverage", { status: "Inactive" }),
    ],
  },
  {
    label: "Finance", icon: Wallet, needs: "finance",
    items: [
      item("Transactions", "Transactions"),
      item("Worker Earnings", "Earnings"),
      item("Platform Commissions", "Commissions"),
      item("Invoices", "Invoices"),
      item("Settlements", "Settlements"),
    ],
  },
  {
    label: "Reports", icon: ChartColumn,
    items: [
      item("Booking Reports", "Reports"),
      item("Workforce Reports", "Reports", { kind: "workers" }),
      item("Customer Reports", "Reports", { kind: "customers" }),
      item("Finance Reports", "Reports", { kind: "revenue" }),
    ],
  },
  {
    label: "Settings", icon: Settings,
    items: [
      item("Preferences", "Settings"),
      item("Security", "Settings", { tab: "security" }),
      item("Audit Log", "Audit"),
    ],
  },
];

/** What this person may open. The server checks every request again. */
export const navigationOf = (user) =>
  user?.super ? SUPER_NAVIGATION : ADMIN_NAVIGATION.filter((g) => may(user, g.needs)).map((g) => (g.items ? { ...g, items: g.items.filter((x) => may(user, x.needs)) } : g));
export const pagesOf = (user) => [...new Set(navigationOf(user).flatMap((g) => (g.items || [g]).map((x) => x.page)))].filter((p) => p !== "Profile");

export const linkTo = (x) => {
  const query = new URLSearchParams(x.query || {}).toString();
  return adminBase() + (x.page === "Overview" ? "" : "/" + x.page) + (query ? "?" + query : "");
};

/** The entry that matches the address best: every filter it names must be set, and the most specific one wins. */
export function activeEntry(navigation, page, search) {
  const params = new URLSearchParams(search);
  let best = null;
  for (const group of navigation)
    for (const child of group.items || [group]) {
      if (child.page !== page) continue;
      const wanted = Object.entries(child.query || {});
      if (wanted.every(([k, v]) => params.get(k) === v) && (!best || wanted.length > best.score)) best = { group, child, score: wanted.length };
    }
  return best;
}

export const destinationsOf = (user) => navigationOf(user).flatMap((g) => (g.items ? g.items.map((x) => ({ ...x, group: g.label })) : [g]));
