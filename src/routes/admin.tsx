import { openOnThisMonth } from "@/lib/use-payroll-window-selection";
import { pageIdentityFor } from "@/components/viz/page-identity";
import { NotificationSlideIn } from "@/components/NotificationSlideIn";
import {
  createFileRoute,
  Link,
  Outlet,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useMineFilter } from "@/lib/use-manager-scope";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTrackOnlinePresence } from "@/lib/online-presence";
import { MoonStar, Siren, Activity, Map as MapIcon, CircleHelp, Building2, CalendarCheck, Package, ListTodo, Scale, GraduationCap, CalendarClock, Route as RouteIcon, UserRound, IdCard } from "lucide-react";
import {
  Banknote,
  Bell,
  BookOpen,
  Boxes,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  ClipboardList,
  BadgeCheck,
  Clock,

  Wallet,
  FileText,
  Files,
  Fuel,
  Gauge,
  Home,
  Inbox,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Car,
  CreditCard,
  MapPin,
  Menu,
  PackageOpen,
  Receipt,
  ReceiptText,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  UserPlus,
  Users,
  Warehouse,
  Wind,
  Wrench,
  Briefcase,
  Tag,
  UserCheck,
  Moon,
  Sun,
  Sunrise,
  Radio,
  TrendingUp,
} from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { SmartListLayout } from "@/components/SmartListLayout";
import brandLogo from "@/assets/radiant-logo-192.png.asset.json";
import type { BottomNavMoreItem } from "@/components/MobileBottomNav";
import { useMobileApp, useMobileAppRootFlag } from "@/components/mobile/mobile-app";
import { MobileTopBar } from "@/components/mobile/MobileTopBar";
import { MobileNavBar, type NavBarItem } from "@/components/mobile/MobileNavBar";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { SettleGate } from "@/components/SettleGate";
import { FrameSkeleton, MenuSkeleton, PageSkeleton } from "@/components/Skeletons";
import { MobileFab } from "@/components/mobile/MobileFab";
import { MobileMoreSheet, type MoreSection } from "@/components/mobile/MobileMoreSheet";
import { useT } from "@/lib/i18n";
import { NotificationBell } from "@/components/NotificationBell";
import { WorkDayCompanion } from "@/components/WorkDayCompanion";
import { HelpFinder } from "@/components/HelpFinder";
import { AttendanceUploadTray } from "@/components/attendance/AttendanceUploadTray";
import { QuickSearch, QuickSearchButton } from "@/components/QuickSearch";
import { TravelRecorder } from "@/components/field/TravelRecorder";
import { DutyAlert } from "@/components/duty/DutyAlert";
import { NightNavBadge } from "@/components/night/VisitRouteSwitch";
import { NightRouteAlert } from "@/components/night/NightRouteAlert";
import { VisitAlert } from "@/components/radar/VisitAlert";
import { DeploymentAlert } from "@/components/control-room/DeploymentAlert";
import { MyDeploymentCard } from "@/components/control-room/MyDeployments";
import { DriverVehicleAlert } from "@/components/transport/DriverVehicleAlert";
import { TaskAlert } from "@/components/tasks/TaskAlert";
import { FirstLoginCode } from "@/components/FirstLoginCode";
import { ImpersonationBanner, ViewAsUserButton } from "@/components/ImpersonationControls";
import { AppleNativeSetupCard } from "@/components/AppleNativeSetupCard";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { readStoredAuthUser, useAuth } from "@/lib/auth";
import { useMe } from "@/lib/use-me";
import { isTempCode } from "@/lib/person-check";
import { useLiveLocationBeacon } from "@/lib/use-live-location-beacon";
import { SaveConfirmGuard } from "@/components/SaveConfirmGuard";
import { useDutyLanguage } from "@/lib/duty-language";
import type { DutyKey } from "@/lib/duty-words";
import { useCurrentPermissions } from "@/lib/rbac";
import { isControlRoomHome } from "@/lib/control-room";
import { TRANSPORT_COST_PAGES } from "@/components/transport/expenses/TransportCostTabs";
import { RoutePermissionGuard } from "@/components/RoutePermissionGuard";
import { currentNavPath } from "@/lib/current-nav-path";
import { RBAC_MODULES } from "@/lib/rbac-modules";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { useTheme } from "@/lib/use-theme";
import { isNativePlatform } from "@/lib/native";
import { toast } from "sonner";
import { isAdminConsoleRole, isFieldOfficerRole, OPERATIONS_ROLES } from "@/lib/role-keys";
import { useSecondaryPostings } from "@/lib/use-secondary-postings";
import { useCardEntrance } from "@/lib/use-card-entrance";
import { clearUsed } from "@/lib/quick-search";




export const Route = createFileRoute("/admin")({
  // The signed-in shell depends on the browser session, so server HTML can only
  // ever be a throwaway guess that React then has to discard and re-render.
  ssr: false,
  head: () => ({ meta: [
    { title: "Operations Console | Radiant Guard Services" },
    { name: "description", content: "Manage Radiant operations, employees, clients and contracts." },
    { property: "og:title", content: "Operations Console | Radiant Guard Services" },
    { property: "og:description", content: "Manage Radiant operations, employees, clients and contracts." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: AdminLayout,
  pendingComponent: FrameSkeleton,
  pendingMinMs: 0, // start as soon as the code is ready (was a fixed half second on every opening)
});

type LeafItem = {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  search?: Record<string, unknown>;
  sub?: string; // optional sub-module key for RBAC filtering
  module?: string; // RBAC module of this entry when it differs from its group's
  adminOnly?: boolean; // only super admins & inventory managers
};

type GroupItem = {
  key: string;
  label: string;
  sub?: string; // optional sub-module key for RBAC filtering on top-level entries
  icon: React.ComponentType<{ className?: string }>;
  module?: string;
  to?: string;
  children?: LeafItem[];
  activePrefixes?: string[];
  exact?: boolean;
  /** Short explanation shown as a tooltip on the menu entry. */
  hint?: string;
};

const salesChildren: LeafItem[] = [
  { to: "/admin/sales/dashboard", label: "Sales Dashboard", icon: LayoutDashboard, sub: "dashboard" },
  { to: "/admin/sales/prospects", label: "Prospects", icon: Users, sub: "prospects" },
  // One "Clients & Contracts" entry (owner 15-Dec): each row offers View client / View contract. The Sales-only
  // Clients list shows only to people without Contracts view.
  { to: "/admin/sales/clients", label: "Clients", icon: FileText, sub: "clients" },
  { to: "/admin/contracts/client-contracts", label: "Clients & Contracts", icon: Files, module: "contracts" },
];

// Hiring hub: everything from a job opening to the first day (and coming back), in one place.
const recruitmentChildren: LeafItem[] = [
  { to: "/admin/hr/recruitment/dashboard", label: "Hiring overview", icon: LayoutDashboard, sub: "dashboard" },
  { to: "/admin/hr/joiners", label: "New joiners & rehire", icon: UserPlus, module: "employees", sub: "joiners" },
  { to: "/admin/hr/recruitment/openings", label: "Openings", icon: FileText, sub: "openings" },
  { to: "/admin/hr/recruitment/candidates", label: "Applicants", icon: Users, sub: "candidates" },
  { to: "/admin/hr/recruitment/interviews", label: "Interviews", icon: Clock, sub: "interviews" },
  { to: "/admin/hr/recruitment/onboarding", label: "Offer approvals", icon: BadgeCheck, sub: "onboarding" },
  { to: "/admin/hr/recruitment/documents", label: "Employee documents", icon: FileText, sub: "dashboard" },
  { to: "/admin/hr/recruitment/id-cards", label: "ID cards", icon: IdCard, sub: "dashboard" },
];


const TRANSPORT_RECORD_PAGES: string[] = TRANSPORT_COST_PAGES.filter((p) => p.key !== "all").map((p) => p.to);
const vehiclesChildren: LeafItem[] = [
  { to: "/admin/vehicles/trips", label: "Trips", icon: RouteIcon, sub: "trips" },
  { to: "/admin/vehicles/expense-manager", label: "Expenses", icon: Fuel, sub: "expense_manager" },
  { to: "/admin/vehicles/inventory", label: "Vehicles", icon: Car, sub: "vehicle_inventory" },
  { to: "/admin/vehicles/drivers", label: "Drivers", icon: UserRound, sub: "drivers" },
  { to: "/admin/vehicles/fastags", label: "FASTag", icon: CreditCard, sub: "fastag_manager" },
  { to: "/admin/vehicles/insurances", label: "Insurance", icon: ShieldCheck, sub: "insurance_manager" },
  { to: "/admin/vehicles/pucs", label: "PUC", icon: Wind, sub: "puc_manager" },
  { to: "/admin/vehicles/service-manager", label: "Service History", icon: Wrench, sub: "service_manager" },
];

const assetsChildren: LeafItem[] = [
  { to: "/admin/assets/inventory", label: "Asset Inventory", icon: Home, sub: "asset_inventory" },
  { to: "/admin/assets/loan-manager", label: "Loan Manager", icon: Banknote, sub: "loan_manager" },
  { to: "/admin/assets/expense-manager", label: "Asset Expenses", icon: Receipt, sub: "expense_manager" },
];

// Names are the page titles, daily jobs first (Access Control uses the same names).
const inventoryChildren: LeafItem[] = [
  { to: "/admin/inventory", label: "Uniform overview", icon: LayoutDashboard },
  { to: "/admin/inventory/issuances", label: "Give to guard", icon: UserPlus, sub: "issuances" },
  { to: "/admin/inventory/demands", label: "Requests", icon: Inbox, sub: "demands" },
  { to: "/admin/inventory/transfers", label: "Transfers", icon: Boxes, sub: "transfers" },
  { to: "/admin/inventory/stock", label: "Stock", icon: Wallet, sub: "stock_report" },
  { to: "/admin/inventory/purchase-orders", label: "Purchase orders", icon: FileText, sub: "purchase_orders" },
  { to: "/admin/inventory/goods-receipts", label: "Deliveries", icon: ClipboardList, sub: "goods_receipts" },
  { to: "/admin/inventory/collections", label: "Collections", icon: Inbox, sub: "collections" },
  { to: "/admin/inventory/stock-ledger", label: "Who got what", icon: Banknote, sub: "stock_ledger" },
  { to: "/admin/inventory/distribution", label: "State-wise distribution", icon: MapIcon, sub: "distribution" },
  { to: "/admin/inventory/items", label: "Products", icon: PackageOpen, sub: "item_master" },
  { to: "/admin/inventory/vendors", label: "Vendors", icon: ShoppingBag, sub: "vendors" },
  { to: "/admin/inventory/rate-cards", label: "Vendor price lists", icon: FileText, sub: "rate_cards" },
  { to: "/admin/inventory/warehouses", label: "Warehouses", icon: Warehouse, sub: "warehouses" },
  { to: "/admin/inventory/caps", label: "Uniform Cap", icon: Gauge, adminOnly: true },
];




const CONTROL_DASHBOARD = "/admin/field-sense/control-dashboard";

const fieldSenseToolChildren: LeafItem[] = [
  { to: CONTROL_DASHBOARD, label: "Control Room", icon: LayoutDashboard, sub: "deployments" },
  { to: "/admin/field-sense/clients", label: "Client Requests", icon: Building2, sub: "deployments" },
  { to: "/admin/field-sense/deployments", label: "Deployments", icon: Siren, sub: "deployments" },
  { to: "/admin/field-sense/team", label: "Day Patrol", icon: Users, sub: "day_patrol" },
  { to: "/admin/field-sense/night-route", label: "Night Route", icon: MoonStar, sub: "day_patrol" },
  { to: "/admin/field-sense/expenses", label: "Field Expenses", icon: Wallet, sub: "expense_manager" },
  { to: "/admin/field-sense/reports", label: "Reports", icon: FileText, sub: "reports" },
  { to: "/admin/field-sense/attendance-rules", label: "Attendance Rules", icon: MapPin, sub: "day_patrol" },
  { to: "/admin/field-sense/presence-checks", label: "Presence Checks", icon: UserCheck, sub: "day_patrol" },
];

// One Radar (Field Sense) menu; only the landing dashboard differs for the
// control-center roles, who use the main dashboard as their Radar home.
const fieldSenseChildren: LeafItem[] = [
  { to: "/admin/field-sense", label: "Dashboard", icon: LayoutDashboard, sub: "dashboard" },
  ...fieldSenseToolChildren,
];

const controlCenterRadarChildren: LeafItem[] = [
  { to: "/admin/dashboard", label: "Dashboard", icon: LayoutDashboard },
  ...fieldSenseToolChildren,
];



/** Personal pages: not in the control room's short menu, they stay one tap away under the person's name. */
const PERSONAL_GROUPS = new Set(["dashboard", "morning-brief", "tasks", "approvals", "training", "live-staff", "compliance"]);

/** The control room's short menu: one heading, their dashboard first, then the map. */
const CONTROL_ROOM_SECTIONS: typeof NAV_SECTIONS = [{ label: "Menu", keys: ["control-dashboard", "field-sense", "live-staff", "my-attendance", "employees"] }];
const controlRoomOrder = (key: string) => { const i = CONTROL_ROOM_SECTIONS[0]!.keys.indexOf(key); return i < 0 ? 99 : i; };

/** Sidebar categories — shared by the desktop sidebar and the phone "More" sheet. */
const NAV_SECTIONS: Array<{ label: string; keys: string[] }> = [
  { label: "Menu", keys: ["dashboard", "morning-brief", "tasks", "approvals"] },
  { label: "Operations", keys: ["inventory", "vehicles", "assets", "office-expenses", "live-staff"] },
  { label: "HR", keys: ["employees", "recruitment", "attendance", "payroll"] },
  // Organizations live with Sales (owner 15-Dec): new organisations are created from a deal.
  { label: "Sales & Contracts", keys: ["sales", "org-manager"] },
  { label: "Finance", keys: ["invoice"] },
  { label: "Surveillance", keys: ["field-sense"] },
  { label: "Legal", keys: ["case-desk"] },
  { label: "Compliance", keys: ["compliance"] },
  { label: "Admin", keys: ["control"] },
  // Personal pages come last, so the work menus start higher (attendance also has its button in the top bar).
  { label: "For me", keys: ["my-attendance", "my-inventory", "training"] },
];

function maskPhone(phone: string) {
  const d = phone.replace(/\D/g, "");
  return `+91 ••• ••• ${d.slice(-4)}`;
}
// Derived path→(module,sub) map from the RBAC registry so any sub-module route
// can be gated by canSub without hand-maintaining a duplicate list.
const subPathList: { prefix: string; module: string; sub: string }[] = (() => {
  const list: { prefix: string; module: string; sub: string }[] = [];
  for (const m of RBAC_MODULES) {
    for (const s of m.subModules) {
      if (s.path) list.push({ prefix: s.path, module: m.key, sub: s.key });
    }
  }
  return list.sort((a, b) => b.prefix.length - a.prefix.length);
})();


function AdminLayout() {
  const navigate = useNavigate();
  const { user, logout, isReady } = useAuth();
  const me = useMe();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  useCardEntrance(pathname);
  // Live location beacon: streams an on-duty field officer's position from every
  // screen, so Radar viewers see them move in real time.
  useLiveLocationBeacon();
  const [presenceUid, setPresenceUid] = useState<string | null>(null);
  useEffect(() => {
    if (!user) { setPresenceUid(null); return; }
    // Local session read: getUser() made an auth-server round-trip on every
    // sign-in / identity refresh just to learn our own id.
    void import("@/integrations/supabase/client").then(({ supabase }) =>
      supabase.auth.getSession().then(({ data }) => setPresenceUid(data.session?.user.id ?? null)),
    );
  }, [user]);
  useTrackOnlinePresence(presenceUid);
  const { can, canSub, canExplicit, canWidget, canWidgetGranted, isLoading: permsReading, isSuperAdmin: isRbacSuperAdmin, roleKey } = useCurrentPermissions();
  // Only the first read of a person's access waits. A later re-read runs behind the open page:
  // taking the page down for it made everything flash and jump, and lost what was being typed.
  useCurrentUserRole(); // read together with the access rows, so the page behind them does not wait for a second round
  // The first page takes over from the loading picture without an entrance motion (that looked like a blink).
  const firstPathRef = useRef(pathname);
  const movedRef = useRef(false);
  if (pathname !== firstPathRef.current) movedRef.current = true;
  const accessReadFor = useRef<string | null>(null);
  if (!permsReading && user?.phone) accessReadFor.current = user.phone;
  const permsLoading = permsReading && accessReadFor.current !== user?.phone;
  // useAuth and RBAC hydrate in separate hook instances. Preserve the explicit
  // authenticated role during that hand-off so the route guard cannot issue a
  // one-way frontline redirect before RBAC catches up.
  const isSuperAdmin = user?.role === "super_admin" || isRbacSuperAdmin;
  // Frontline / FO-onboarded employees (guards, VMS/BMS operators, housekeeping,
  // drivers, etc.) — anyone who is not super admin, not a field officer, and
  // not on an admin-console role. They see only the employee dashboard,
  // their uniform, notifications and their own profile.
  // Users with NO role_key at all (freshly onboarded frontline staff) are
  // treated as frontline too — otherwise they'd land on the admin dashboard
  // with an empty sidebar.
  const isGuardRole =
    !isSuperAdmin &&
    !permsLoading &&
    (!roleKey || !(isAdminConsoleRole(roleKey) || isFieldOfficerRole(roleKey)));

  // Temporary guards: one page (duty, photos, documents) until their days are over.
  const isTemporaryGuard = isGuardRole && isTempCode(me.employeeCode);

  // Access Control switch "Control room" (Radar): the full map is the home page and the menu is short.
  const controlRoom = isControlRoomHome({ isSuperAdmin, isGuard: isGuardRole || !roleKey, isFieldOfficer: isFieldOfficerRole(roleKey), can, canExplicit });

  const dashboardHref =
    isGuardRole
      ? "/admin/employee-dashboard"
      : controlRoom
        ? "/admin/field-sense"
      : roleKey === "field_officer" && !isSuperAdmin
        ? "/admin/field-dashboard"
        : "/admin/dashboard";


  const [mobileOpen, setMobileOpen] = useState(false);
  // This page never renders on the server, so the saved width can be used from the first frame.
  const [collapsed, setCollapsedState] = useState(() => typeof window !== "undefined" && window.localStorage.getItem("radiant.sidebar.collapsed") === "1");
  // The page you are on is always visible in the side menu, even when it sits low in the list.
  const sideNavRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const t = window.setTimeout(() => {
      const nav = sideNavRef.current;
      const current = nav?.querySelectorAll<HTMLElement>('[aria-current="page"]');
      const el = current?.[current.length - 1];
      if (!nav || !el) return;
      const box = nav.getBoundingClientRect();
      const item = el.getBoundingClientRect();
      if (item.top >= box.top && item.bottom <= box.bottom - 28) return;
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      nav.scrollTo({ top: nav.scrollTop + item.top - box.top - (box.height - item.height) / 2, behavior: calm ? "auto" : "smooth" });
    }, 120);
    return () => window.clearTimeout(t);
  }, [pathname, collapsed, roleKey]);
  const setCollapsed = (fn: (v: boolean) => boolean) =>
    setCollapsedState((v) => {
      const next = fn(v);
      window.localStorage.setItem("radiant.sidebar.collapsed", next ? "1" : "0");
      return next;
    });
  const [nativeShell, setNativeShell] = useState(false);
  const { theme, toggle: toggleTheme, mounted: themeMounted } = useTheme();
  // Phones (<1024px) and the native app get the Material app shell instead of desktop chrome.
  const mobileApp = useMobileApp();
  useMobileAppRootFlag(mobileApp);
  const router = useRouter();

  useEffect(() => {
    setNativeShell(isNativePlatform());
  }, []);

  // One-time backfill of stored public URLs → signed URLs after buckets were privatized.
  useEffect(() => {
    if (!isSuperAdmin) return;
    const key = "radiant.backfill.signed-urls.v1";
    if (typeof window === "undefined" || window.localStorage.getItem(key)) return;
    window.localStorage.setItem(key, "running");
    (async () => {
      try {
        const mod = await import("@/lib/backfill-signed-urls.functions");
        const res = await mod.backfillSignedUrls();
        window.localStorage.setItem(key, JSON.stringify({ done: true, at: Date.now(), res }));
        console.info("[backfill] signed URLs", res);
      } catch (e) {
        window.localStorage.removeItem(key);
        console.error("[backfill] failed", e);
      }
    })();
  }, [isSuperAdmin]);

  const pathToModule: { prefix: string; module: string }[] = [
    { prefix: "/admin/customers", module: "organizations" },
    { prefix: "/admin/contracts", module: "contracts" },
    { prefix: "/admin/sales", module: "sales_marketing" },
    { prefix: "/admin/employees", module: "employees" },
    { prefix: "/admin/deductions", module: "payroll" },
    { prefix: "/admin/additions", module: "payroll" },
    { prefix: "/admin/employer-contributions", module: "payroll" },
    { prefix: "/admin/deduction-type-manager", module: "control_center" },
    { prefix: "/admin/addition-type-manager", module: "control_center" },
    { prefix: "/admin/vehicles", module: "vehicles" },
    { prefix: "/admin/assets", module: "assets" },
    { prefix: "/admin/inventory", module: "inventory" },
    { prefix: "/admin/attendance", module: "attendance" },
    { prefix: "/admin/payroll", module: "payroll" },
    { prefix: "/admin/invoice", module: "invoice" },
    { prefix: "/admin/invoice-bulk-generate", module: "invoice" },
    { prefix: "/admin/rbac", module: "rbac" },
    { prefix: "/admin/control-center", module: "control_center" },
    { prefix: "/admin/professional-tax-manager", module: "control_center" },
    { prefix: "/admin/lwf-manager", module: "control_center" },
    { prefix: "/admin/duty-manager", module: "control_center" },
    { prefix: "/admin/service-type-manager", module: "control_center" },
    { prefix: "/admin/payroll-manager", module: "control_center" },
    { prefix: "/admin/payroll-days-manager", module: "control_center" },
    { prefix: "/admin/allowance-manager", module: "control_center" },
    { prefix: "/admin/billing-type-manager", module: "control_center" },
    { prefix: "/admin/invoice-numbering", module: "control_center" },
    { prefix: "/admin/designation-manager", module: "control_center" },
    { prefix: "/admin/department-manager", module: "control_center" },
    { prefix: "/admin/platform-settings", module: "control_center" },
    { prefix: "/admin/login-codes", module: "control_center" },
    { prefix: "/admin/client-logins", module: "control_center" },
    { prefix: "/admin/cost-component-manager", module: "control_center" },
    { prefix: "/admin/ex-service-manager", module: "control_center" },
    { prefix: "/admin/offboarding-reason-manager", module: "control_center" },
    { prefix: "/admin/language-manager", module: "control_center" },
    { prefix: "/admin/company-documents", module: "control_center" },
    { prefix: "/admin/policy-manager", module: "control_center" },
    { prefix: "/admin/system-logs", module: "control_center" },
    { prefix: "/admin/asset-manager", module: "control_center" },
    { prefix: "/admin/attendance-code-manager", module: "control_center" },
    { prefix: "/admin/public-holiday-manager", module: "control_center" },
    { prefix: "/admin/esic-branch-manager", module: "control_center" },
    { prefix: "/admin/mis-manager", module: "control_center" },
    { prefix: "/admin/migration-utility", module: "control_center" },
    { prefix: "/admin/org-settings", module: "control_center" },
    { prefix: "/admin/contract-expiry-alerts", module: "control_center" },
  ];
  // Staff with a secondary billable posting (e.g. FO also a Security Guard)
  // get their guard pages merged into their own menu.
  const { postings: secondaryPostings, hasSecondary } = useSecondaryPostings(!!user && !isSuperAdmin);
  // Where this person must go instead of this page (null = the page is theirs).
  const sendTo = ((): string | null => {
    if (!isReady || permsLoading || !user) return null;
    // Read the verified login snapshot too: a restored administrator must not be
    // sent to the employee dashboard before the permissions have caught up.
    if (readStoredAuthUser()?.role === "super_admin") {
      // A Super Admin left on the personal page (old bookmark, sign-in hand-off) goes back to the main dashboard.
      return pathname === "/admin/employee-dashboard" ? "/admin/dashboard" : null;
    }
    if (pathname === "/admin/hr/recruitment/interviews" || /^\/admin\/hr\/recruitment\/candidates\/[^/]+$/.test(pathname)) return null;
    // Recover managers stranded by old personal-dashboard bookmarks/fallbacks.
    if (!isGuardRole && !isFieldOfficerRole(roleKey) && !hasSecondary && pathname === "/admin/employee-dashboard") {
      return dashboardHref;
    }
    // The control room looks people up on its own list: the full record (scans, bank, wages) is not for it.
    if (controlRoom && pathname.startsWith("/admin/candidates/")) return "/admin/employees";
    if (controlRoom && pathname.replace(/\/$/, "") === "/admin/dashboard") return dashboardHref;
    // "Duty time is over" and other alerts open /admin/dashboard: a field officer's own home has End duty, that page has not.
    if (isFieldOfficerRole(roleKey) && pathname.replace(/\/$/, "") === "/admin/dashboard") return dashboardHref;
    // Guards have no module-based permissions; restrict them to their personal pages.
    if (isGuardRole && isTemporaryGuard) {
      return pathname === "/admin/employee-dashboard" || pathname === "/admin/notifications" ? null : "/admin/employee-dashboard";
    }
    if (isGuardRole) {
      const allowed =
        pathname === "/admin/employee-dashboard" ||
        pathname === "/admin/my-inventory" ||
        pathname === "/admin/profile" ||
        pathname === "/admin/my-attendance" ||
        pathname === "/admin/my-training" ||
        pathname === "/admin/morning-brief" ||
        // Tasks given to a guard open like anyone's (the page shows only his own).
        pathname === "/admin/tasks" ||
        pathname === "/admin/notifications" ||
        pathname.startsWith("/admin/my-inventory/") ||
        pathname.startsWith("/admin/notifications/");
      return allowed ? null : "/admin/employee-dashboard";
    }
    const hit = pathToModule.find((p) => pathname === p.prefix || pathname.startsWith(p.prefix + "/"));
    if (!hit) return null;
    if (hit.module === "inventory" && roleKey === "field_officer" && (
      pathname === "/admin/inventory" ||
      pathname === "/admin/inventory/" ||
      pathname.startsWith("/admin/inventory/demands") ||
      pathname.startsWith("/admin/inventory/goods-receipts") ||
      pathname.startsWith("/admin/inventory/collections") ||
      pathname.startsWith("/admin/inventory/issuances")
    )) {
      return null;
    }
    // The old client list address is the Clients & Contracts list for Contracts viewers (owner 15-Dec).
    if (pathname.replace(/\/$/, "") === "/admin/sales/clients" && can("contracts")) return "/admin/contracts/client-contracts";
    // One client's page (rate revision links) is the same view Clients & Contracts opens — Contracts viewers may open it.
    if (/^\/admin\/sales\/clients\/[^/]+$/.test(pathname) && can("contracts")) return null;
    // An approver named in Workflow Manager may have no Sales access: the same deal opens in Approvals.
    if (!can(hit.module) && /^\/admin\/sales\/prospects\/[^/]+$/.test(pathname)) {
      return "/admin/approvals";
    }
    if (!can(hit.module)) {
      // Never hop to an unrelated module: a denied page returns the user to
      // their own dashboard, so a link never appears to open a different tool.
      return dashboardHref;
    }
    // Sub-module gating: enforce canSub for any known sub-module path.
    const subHit = subPathList.find((p) => pathname === p.prefix || pathname.startsWith(p.prefix + "/"));
    if (subHit) {
      if (subHit.module === "inventory" && ["demands", "goods_receipts", "collections", "issuances"].includes(subHit.sub) && roleKey === "field_officer") return null;
      if (!canSub(subHit.module, subHit.sub)) {
        // Return to the actual module hub. Never choose the first child route,
        // which previously sent denied Control Center links to Deduction Types.
        const modulePath = RBAC_MODULES.find((m) => m.key === subHit.module)?.path;
        const dest = modulePath && can(subHit.module) ? modulePath : dashboardHref;
        return dest;
      }
    }
    return null;
  })();
  // The page is not drawn from here until the new one has loaded: the address changes at once, but the old page would
  // still be shown for a moment, and one that redirects too sent the person back, over and over, until it crashed.
  const arrived = useRouterState({ select: (s) => s.resolvedLocation?.pathname === s.location.pathname });
  const leaving = useRef(false);
  if (sendTo && sendTo !== pathname) leaving.current = true;
  else if (arrived) leaving.current = false;
  useEffect(() => {
    if (sendTo && sendTo !== pathname) navigate({ to: sendTo, replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendTo, pathname]);


  useEffect(() => {
    if (!isReady) return;
    if (!user) navigate({ to: "/login", replace: true });
  }, [user, isReady, navigate]);

  // Offboarding gate: if a signed-in employee is deactivated, sign them out.
  useEffect(() => {
    if (!isReady || !user || isSuperAdmin) return;
    let alive = true;
    let strikes = 0;
    const check = async () => {
      try {
        const { data } = await supabase.rpc("is_current_employee_active" as never);
        if (!alive) return;
        if (data === false) {
          // Two consecutive definite "disabled" answers before signing out, so a
          // single flaky call can never log an active user out.
          strikes += 1;
          if (strikes < 2) return;
          toast.error("Your access has been disabled. Signing you out.");
          logout();
        } else if (data === true) {
          strikes = 0;
        }
      } catch { /* ignore transient */ }
    };
    void check();
    const t = setInterval(check, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, [isReady, user, isSuperAdmin, logout]);

  // Session hydration is handled once by the root shell. This listener only
  // tears down signed-in data on logout; duplicating sign-in invalidation here
  // caused every expensive screen query to start again.
  const queryClient = useQueryClient();
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        queryClient.clear();
        clearUsed(window.localStorage);
      }
    });
    return () => data.subscription.unsubscribe();
  }, [queryClient]);


  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  function handleLogout() {
    logout();
    navigate({ to: "/login", replace: true });
  }

  const under = (path: string) => pathname === path || pathname.startsWith(path + "/");
  // One "Expenses" in the menu: people who see vehicle and office expenses get the joint page, never two entries.
  const seesTransportCosts = isSuperAdmin || canSub("vehicles", "expense_manager");
  const jointExpenses = seesTransportCosts && (isSuperAdmin || can("office_expenses"));
  const onExpenses = ["/admin/expenses", "/admin/vehicles/expense-manager", ...TRANSPORT_RECORD_PAGES].some(under);
  // The control room's dashboard sits under the map's address but is a menu entry of its own.
  const isActive = (path: string) => (under(path) && !(controlRoom && path === "/admin/field-sense" && under(CONTROL_DASHBOARD))) || (path === "/admin/vehicles/expense-manager" && (jointExpenses ? onExpenses : TRANSPORT_RECORD_PAGES.some(under)));
  const isFieldOfficer = !isSuperAdmin && roleKey === "field_officer";
  const secondaryDutyLabel = hasSecondary ? `My ${secondaryPostings[0].designation_name} Duty` : "";
  // The older short menu of the control_center role, until its people get the switch.
  const isControlCenterRole = !controlRoom && (roleKey === "control_center_head" || roleKey === "control_center");

  const groups: GroupItem[] = useMemo(
    () => [
      { key: "dashboard", label: "Dashboard", icon: LayoutDashboard, to: dashboardHref, activePrefixes: ["/admin/dashboard", "/admin/field-dashboard"] },
      { key: "org-manager", label: "Organizations", hint: "Parent companies you bill — each has one or more client sites", module: "organizations", sub: "organization_manager", icon: Building2, to: "/admin/customers/customer-manager", activePrefixes: ["/admin/customers/customer-manager"] },
      // Clients live once, under Sales & Contracts ("Clients & Contracts", owner 16-Dec); the client
      // record page (/admin/customers/unit-manager) stays reachable from there.
      { key: "sales", label: "Sales & Contracts", module: "sales_marketing", icon: TrendingUp, children: salesChildren, activePrefixes: ["/admin/sales", "/admin/contracts"] },
      { key: "recruitment", label: "Hiring", module: "recruitment", icon: UserPlus, children: recruitmentChildren, activePrefixes: ["/admin/hr/recruitment", "/admin/hr/joiners"] },
      { key: "employees", label: "Employees", module: "employees", icon: Users, to: "/admin/employees", activePrefixes: ["/admin/employees", "/admin/candidates"] },

      { key: "attendance", label: "Attendance", module: "attendance", icon: CalendarCheck, to: "/admin/attendance", activePrefixes: ["/admin/attendance"] },
      { key: "payroll", label: "Payroll", module: "payroll", icon: Wallet, to: "/admin/payroll", activePrefixes: ["/admin/payroll", "/admin/additions", "/admin/deductions"] },
      { key: "invoice", label: "Invoice", module: "invoice", icon: CreditCard, to: "/admin/invoice", activePrefixes: ["/admin/invoice"] },
      { key: "inventory", label: "Uniform Manager", module: "inventory", icon: Boxes, children: inventoryChildren, activePrefixes: ["/admin/inventory"] },
      { key: "control-dashboard", label: "Dashboard", icon: LayoutDashboard, module: "field_sense", sub: "deployments", to: CONTROL_DASHBOARD, activePrefixes: [CONTROL_DASHBOARD] },
      { key: "field-sense", label: "Radar", icon: Radio, children: fieldSenseChildren, activePrefixes: ["/admin/field-sense"], module: "field_sense" },
      { key: "vehicles", label: "Transport", module: "vehicles", icon: Car, to: "/admin/vehicles", children: vehiclesChildren, activePrefixes: ["/admin/vehicles"] },
      { key: "office-expenses", label: "Expenses", module: "office_expenses", icon: ReceiptText, to: "/admin/expenses", activePrefixes: ["/admin/expenses"] },
      { key: "assets", label: "Assets", module: "assets", icon: Package, to: "/admin/assets", children: assetsChildren, activePrefixes: ["/admin/assets"] },
      
      { key: "tasks", label: "Tasks", icon: ListTodo, to: "/admin/tasks", activePrefixes: ["/admin/tasks"] },
      { key: "approvals", label: "Approvals", icon: BadgeCheck, to: "/admin/approvals", activePrefixes: ["/admin/approvals"] },
      { key: "case-desk", label: "Case Desk", module: "legal_cases", icon: Scale, to: "/admin/cases", activePrefixes: ["/admin/cases"] },
      { key: "morning-brief", label: "Morning Brief", module: "dashboard", icon: Sunrise, to: "/admin/morning-brief", activePrefixes: ["/admin/morning-brief"] },
      { key: "live-staff", label: "Staff Attendance", module: "dashboard", icon: Activity, to: "/admin/live-staff", activePrefixes: ["/admin/live-staff"] },
      { key: "my-attendance", label: "My Attendance", icon: CalendarClock, to: "/admin/my-attendance", activePrefixes: ["/admin/my-attendance"] },
      { key: "training", label: "Training", icon: GraduationCap, to: "/admin/my-training", activePrefixes: ["/admin/my-training"] },
      { key: "compliance", label: "Compliance", icon: ShieldCheck, to: "/admin/compliance", activePrefixes: ["/admin/compliance"] },
      { key: "control", label: "Control Center", module: "control_center", icon: SlidersHorizontal, to: "/admin/control-center", activePrefixes: ["/admin/control-center", "/admin/customers/state-manager", "/admin/customers/branch-manager"] },
    ],
    [dashboardHref, isFieldOfficer],
  );

  const isInventoryOnly =
    !isSuperAdmin &&
    can("inventory") &&
    !can("organizations") &&
    !can("contracts") &&
    !can("employees") &&
    !can("vehicles") &&
    !can("assets") &&
    !can("attendance") &&
    !can("payroll") &&
    !can("invoice");
  const filteredInventoryChildren = useMemo(
    () => {
      const isFO = roleKey === "field_officer";
      const isInvAdmin = isSuperAdmin || roleKey === "inventory_manager" || roleKey === "inventory";
      const visibleInventoryChildren = inventoryChildren.filter((c) => c.to !== "/admin/inventory/collections" || isFO);
      if (isSuperAdmin) return visibleInventoryChildren.filter((c) => !c.adminOnly || isInvAdmin);
      const list = visibleInventoryChildren.filter((c) => {
        if (c.adminOnly) return isInvAdmin;
        // These are field-officer workflows — bypass sub-permission gating for FOs.
        if (isFO && [
          "/admin/inventory",
          "/admin/inventory/demands",
          "/admin/inventory/goods-receipts",
          "/admin/inventory/collections",
          "/admin/inventory/issuances",
        ].includes(c.to)) return true;
        return !c.sub || canSub("inventory", c.sub);
      });
      if (isFO) return list.filter((c) => [
        "/admin/inventory",
        "/admin/inventory/demands",
        "/admin/inventory/goods-receipts",
        "/admin/inventory/issuances",
        "/admin/inventory/collections",
      ].includes(c.to));
      return list;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isSuperAdmin, permsLoading, roleKey],
  );

  const isGuard = isGuardRole;
  const { t: dutyT } = useDutyLanguage();
  const guardGroups: GroupItem[] = useMemo(() => [
    { key: "dashboard", label: "My Dashboard", icon: LayoutGrid, to: "/admin/employee-dashboard", activePrefixes: ["/admin/employee-dashboard"] },
    { key: "my-inventory", label: "My Uniform", icon: Boxes, to: "/admin/my-inventory", activePrefixes: ["/admin/my-inventory"] },
    { key: "my-attendance", label: "My Attendance", icon: CalendarClock, to: "/admin/my-attendance", activePrefixes: ["/admin/my-attendance"] },
    { key: "training", label: "Training", icon: GraduationCap, to: "/admin/my-training", activePrefixes: ["/admin/my-training"] },
  ], []);

  // Drivers are the most limited transport users: only their dashboard
  // (trips, check-in, fuel), their attendance and training — no fleet console.
  const isDriver = roleKey === "transport" && me.designation.trim().toLowerCase() === "driver";
  const driverGroups: GroupItem[] = [
    { key: "dashboard", label: "My Dashboard", icon: LayoutGrid, to: "/admin/dashboard", activePrefixes: ["/admin/dashboard"] },
    { key: "my-attendance", label: "My Attendance", icon: CalendarClock, to: "/admin/my-attendance", activePrefixes: ["/admin/my-attendance"] },
    { key: "training", label: "Training", icon: GraduationCap, to: "/admin/my-training", activePrefixes: ["/admin/my-training"] },
  ];

  const visibleGroups: GroupItem[] = (() => {
    // Everyone has their own brief: right after the dashboard on the short menus too.
    const withBrief = (list: GroupItem[], at = 1): GroupItem[] =>
      canWidget("my_brief")
        ? [...list.slice(0, at), { key: "morning-brief", label: "My Brief", icon: Sunrise, to: "/admin/morning-brief", activePrefixes: ["/admin/morning-brief"] }, ...list.slice(at)]
        : list;
    if (isDriver && !isSuperAdmin) return withBrief(driverGroups);
    if (isTemporaryGuard) return guardGroups.slice(0, 1);
    if (isGuard) return withBrief(guardGroups);
    if (isControlCenterRole) {
      const children = controlCenterRadarChildren.filter(
        (item) => !item.sub || canSub("field_sense", item.sub),
      );
      return withBrief([
        {
          key: "field-sense",
          label: "Radar",
          icon: Radio,
          children,
          activePrefixes: ["/admin/dashboard", "/admin/field-sense"],
          module: "field_sense",
        } satisfies GroupItem,
        { key: "training", label: "Training", icon: GraduationCap, to: "/admin/my-training", activePrefixes: ["/admin/my-training"] },
      ]);
    }
    if (isInventoryOnly) {
      return withBrief(filteredInventoryChildren.map<GroupItem>((c, idx) => ({
        key: c.to,
        label: c.label,
        icon: c.icon,
        to: c.to,
        activePrefixes: [c.to],
        exact: idx === 0,
      })));
    }
    // Control room: Radar first, then only the modules Access Control gives.
    const base = (controlRoom ? [...groups].sort((a, b) => controlRoomOrder(a.key) - controlRoomOrder(b.key)) : groups)
      .filter((g) => {
        // Staff Attendance only for whoever Access Control names (the control room manager: people reporting to them).
        const teamAttendance = g.key === "live-staff" && canExplicit("dashboard", "w_attendance_today");
        if (controlRoom && PERSONAL_GROUPS.has(g.key) && !teamAttendance) return false;
        // The control room's own dashboard is a menu entry of its own there; everyone else opens it inside Radar.
        if (g.key === "control-dashboard" && !controlRoom) return false;
        if (g.key === "field-sense") {
          // Field officers use the site visit workflow without the Radar map.
          // Other roles need RBAC access to the field_sense module and map.
          return isFieldOfficer || isSuperAdmin || can("field_sense");
        }
        // Leadership-only analytics surfaces — hidden from field officers and
        // the operations team (their scope is sites, visits and deployments).
        // Staff Attendance (live board of everyone) follows the "Live now" dashboard switch, so teams that
        // only need their own attendance (HR, Finance) do not get it — Access Control decides.
        if (g.key === "morning-brief") return canWidgetGranted("morning_brief") || canWidget("my_brief");
        // Same check as the page itself, so the menu never leads to "Access denied".
        if (g.key === "live-staff") return isSuperAdmin || (canWidget("live_people") && canSub("dashboard", "w_attendance_today"));
        // Office staff: decisions waiting on me and requests I sent. Field officers keep their short menu.
        if (g.key === "approvals") return !isFieldOfficer;
        if (g.key === "compliance") {
          if (isFieldOfficer || (roleKey && OPERATIONS_ROLES.has(roleKey))) return false;
          // Compliance registers are built from the payroll ledger (salary money): follow Payroll access
          // or an explicit Compliance grant in Access Control.
          return isSuperAdmin || can("payroll") || can("compliance");
        }
        // Client/organization masters are leadership surfaces — never for field officers.
        if (g.key === "org-manager" || g.key === "unit-manager") {
          if (isFieldOfficer) return false;
        }
        // Sales & Marketing CRM: Super Admin only until a role is granted sales_marketing.
        // Sales & Contracts: sales people (sales_marketing) and contracts people (contracts) — the children
        // below decide which entries each one sees.
        if (g.key === "sales") return isSuperAdmin || can("sales_marketing") || can("contracts");
        // Recruitment: Super Admin only until a role is granted the recruitment module.
        // Hiring: recruiters (recruitment module) and anyone handling new joiners (employees::joiners).
        if (g.key === "recruitment") return isSuperAdmin || can("recruitment") || canSub("employees", "joiners");
        if (g.key === "inventory" && isFieldOfficer) return true;
        if (!g.module) return true;
        if (!can(g.module)) return false;
        if (g.sub && !canSub(g.module, g.sub)) return false;
        return true;
      })
      .map((g) => {
        if (g.key === "morning-brief" && !canWidgetGranted("morning_brief")) return { ...g, label: "My Brief" };
        if (g.key === "inventory") return { ...g, children: filteredInventoryChildren };
        if (g.key === "live-staff" && controlRoom) return { ...g, label: "My Staff Attendance" };
        if (g.key === "field-sense" && controlRoom) {
          // Every Radar page the person may open (owner 31-Dec); a single page needs no list.
          const kids = (g.children ?? []).filter((c) => c.sub && c.to !== CONTROL_DASHBOARD && canSub("field_sense", c.sub));
          return kids.length > 1
            ? { ...g, children: kids.map((c) => (c.sub === "dashboard" ? { ...c, label: "Live map" } : c)) }
            : { ...g, to: "/admin/field-sense", children: undefined };
        }
        if (g.key === "field-sense" && g.children) {
          let kids = g.children;
          if (isFieldOfficer) {
            // FOs only see the Day Patrol dashboard — no Team/Expenses/Reports.
            kids = kids
              .filter((c) => c.to === "/admin/field-sense")
              .map((c) => ({ ...c, label: "Site Visits" }));
          } else if (!isSuperAdmin) {
            kids = kids.filter((c) => !c.sub || canSub("field_sense", c.sub));
          }
          return { ...g, children: kids };
        }
        if (g.key === "office-expenses" && jointExpenses)
          return { ...g, to: "/admin/vehicles/expense-manager", activePrefixes: ["/admin/expenses", "/admin/vehicles/expense-manager", ...TRANSPORT_RECORD_PAGES] };
        if (!g.module || !g.children) return g;
        const subModule = g.module;
        const filtered = g.children.filter((c) => {
          if (isSuperAdmin) return true;
          const m = c.module ?? subModule;
          if (!can(m)) return false;
          return !c.sub || canSub(m, c.sub);
        }).filter((c) => !(c.to === "/admin/sales/clients" && (isSuperAdmin || can("contracts"))))
          // Service, Insurance, FASTag and PUC are tabs of Transport → Expenses; alone in the menu only for people without Expenses.
          .filter((c) => !(TRANSPORT_RECORD_PAGES.includes(c.to) && seesTransportCosts))
          .filter((c) => !(c.to === "/admin/vehicles/expense-manager" && jointExpenses));
        return { ...g, children: filtered };
      });

    if (hasSecondary && !isGuardRole) {
      const have = new Set(base.flatMap((g) => [g.to, ...(g.children ?? []).map((c) => c.to)]));
      const children: LeafItem[] = [
        { to: "/admin/employee-dashboard", label: "My Guard Dashboard", icon: LayoutGrid },
        { to: "/admin/my-attendance", label: "My Attendance", icon: CalendarClock },
        { to: "/admin/my-inventory", label: "My Uniform", icon: Boxes },
        { to: "/admin/my-training", label: "Training", icon: GraduationCap },
      ].filter((c) => !have.has(c.to));
      if (children.length)
        base.push({
          key: "secondary-duty",
          label: secondaryDutyLabel,
          icon: ShieldCheck,
          children,
          activePrefixes: children.map((c) => c.to),
        });
    }
    return base;
  })();


  const isGroupActive = (g: GroupItem) =>
    !(g.key === "vehicles" && jointExpenses && onExpenses) && !(controlRoom && g.key === "field-sense" && isActive(CONTROL_DASHBOARD)) && (g.activePrefixes ?? []).some((p) => {
      if (g.exact) return pathname === p;
      return pathname === p || pathname.startsWith(p + "/");
    });

  // Menu, top bar and dock show their buttons only once the person's access is known: never a wrong set first.
  const frameReady = isReady && !!user && !permsLoading;
  const sidebarWidth = collapsed ? "lg:w-[84px]" : "lg:w-[260px]";
  // Content panel sits right of the sidebar and under the 84px top bar.
  const mainOffset = nativeShell ? "" : collapsed ? "lg:ml-[84px]" : "lg:ml-[260px]";

  return (
    <TooltipProvider delayDuration={150} skipDelayDuration={100}>
    <div className={cn(
      "relative flex min-h-[100dvh] min-w-0 flex-col lg:block lg:min-h-screen",
      (isFieldOfficer || isGuard) && "bg-white dark:bg-neutral-950",
    )}>
      <AppleNativeSetupCard autoStart nativeOnly className="hidden" />
      <ImpersonationBanner />
      {/* Soft tinted canvas — clean glass backdrop, no grid */}
      {!isFieldOfficer && !isGuard && <div className="pointer-events-none fixed inset-0 z-0 app-canvas" />}





      {/* Desktop top bar — reference layout: logo | module pills | icons + profile */}
      <header
        className={cn(
          "fixed inset-x-0 top-0 z-30 hidden h-[84px] items-center gap-4 bg-frame pr-6 lg:flex",
          nativeShell && "lg:hidden",
        )}
        data-glass="bar"
      >
        <div className={cn("flex shrink-0 items-center", collapsed ? "w-[84px] justify-center" : "w-[260px] pl-7")}>
          {collapsed ? (
            <Link to={dashboardHref} aria-label="Dashboard" className="grid h-11 w-11 place-items-center">
              <img src={brandLogo.url} alt="Radiant" className="h-full w-full object-contain" />
            </Link>
          ) : (
            <Link to={dashboardHref} className="flex min-w-0 items-center">
              <BrandMark />
            </Link>
          )}
        </div>
        <TopModulePills groups={frameReady ? visibleGroups : []} isActive={isActive} isGroupActive={isGroupActive} />
        <div className={cn("ml-auto flex shrink-0 items-center gap-2", !frameReady && "invisible")}>
          {!mobileApp && <WorkDayCompanion mobile={false} />}
          {!isGuard && <QuickSearchButton wide className="inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full bg-secondary px-3 text-[13px] text-foreground transition hover:bg-secondary/70" />}
          {(isSuperAdmin || roleKey === "leadership") && (
            <ViewAsUserButton className="relative inline-grid h-11 w-11 shrink-0 place-items-center rounded-full bg-secondary text-foreground transition hover:bg-secondary/70" />
          )}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={themeMounted && theme === "dark" ? "Light mode" : "Dark mode"}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-secondary text-foreground transition hover:bg-secondary/70"
          >
            {themeMounted && theme === "dark" ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
          </button>
          <NotificationBell triggerClassName="relative inline-grid h-11 w-11 shrink-0 aspect-square place-items-center rounded-full bg-secondary text-foreground outline-none transition hover:bg-secondary/70 focus-visible:ring-2 focus-visible:ring-ring" />
          <div className="ml-2">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="flex items-center gap-3 rounded-full py-1 pl-1 pr-2 text-left outline-none transition hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="relative grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-full bg-sky text-[12px] font-semibold text-accent-secondary">
                      {me.photoUrl ? (
                        <img src={me.photoUrl} alt="" className="absolute inset-0 h-full w-full object-cover object-center" />
                      ) : (
                        me.initials
                      )}
                    </span>
                    <span className="hidden min-w-0 xl:block">
                      <span className="block max-w-[180px] truncate text-[14px] font-medium leading-tight text-foreground">
                        {me.fullName || (user?.phone ? maskPhone(user.phone) : "Account")}
                      </span>
                      <span className="block max-w-[180px] truncate text-[12px] capitalize leading-tight text-muted-foreground">
                        {me.designation || user?.role?.replace("_", " ")}
                      </span>
                    </span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="bottom" sideOffset={8} className="w-60 rounded-2xl">
                  <DropdownMenuLabel>
                    <div className="text-sm font-semibold">
                      {me.fullName || (user?.phone ? maskPhone(user.phone) : "Account")}
                    </div>
                    <div className="text-xs text-muted-foreground capitalize">
                      {me.designation || user?.role?.replace("_", " ")}
                    </div>
                    {user?.phone && (
                      <div className="mt-0.5 font-mono text-[11px] text-muted-foreground/80">
                        {maskPhone(user.phone)}
                      </div>
                    )}
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link to="/admin/profile" className="flex items-center gap-2">
                      <Users className="h-4 w-4" /> My Profile
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link to="/admin/my-attendance" className="flex items-center gap-2">
                      <Clock className="h-4 w-4" /> My Attendance
                    </Link>
                  </DropdownMenuItem>
                  {controlRoom && (
                    <>
                      <DropdownMenuItem asChild>
                        <Link to="/admin/tasks" search={{} as never} className="flex items-center gap-2"><ListTodo className="h-4 w-4" /> My Tasks</Link>
                      </DropdownMenuItem>
                      <DropdownMenuItem asChild>
                        <Link to="/admin/my-training" className="flex items-center gap-2"><GraduationCap className="h-4 w-4" /> Training</Link>
                      </DropdownMenuItem>
                    </>
                  )}

                  <DropdownMenuItem asChild>
                    <Link to="/admin/notifications" className="flex items-center gap-2">
                      <Bell className="h-4 w-4" /> Notifications
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={toggleTheme} className="gap-2">
                    {themeMounted && theme === "dark" ? (
                      <Sun className="h-4 w-4" />
                    ) : (
                      <Moon className="h-4 w-4" />
                    )}
                    {themeMounted && theme === "dark" ? "Light mode" : "Dark mode"}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive">
                    <LogOut className="mr-2 h-4 w-4" /> Log out of Radiant
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
          </div>
        </div>
      </header>

      {/* Desktop sidebar — white frame column under the top bar (reference) */}
      <aside
        className={cn(
          "fixed bottom-0 left-0 top-[84px] z-20 hidden flex-col bg-frame text-foreground transition-[width] duration-300 lg:flex",
          nativeShell && "lg:hidden",
          sidebarWidth,
        )}
        data-glass="side"
        data-collapsed={collapsed ? "true" : "false"}
      >
        {!collapsed && (
          // On laptop-height screens the greeting is one line, so the work menus fit without scrolling.
          <div className="px-7 pb-5 pt-4 short:pb-2 short:pr-3">
            <div className="font-display text-[28px] font-medium leading-[1.12] tracking-[-0.02em] text-foreground short:truncate short:text-[16px]">
              Welcome Back,
              <br className="short:hidden" />{" "}
              <span className={me.fullName ? undefined : "invisible"}>{(me.fullName || "there").split(" ")[0]}!</span>
            </div>
            <div className="mt-2 text-[13px] text-muted-foreground short:hidden">Your operations at a glance</div>
          </div>
        )}
        <nav ref={sideNavRef} className={cn("scrollbar-hide flex-1 overflow-y-auto pb-6 [mask-image:linear-gradient(to_bottom,black_calc(100%-28px),transparent)]", collapsed ? "px-3" : "px-5")}>
          {!frameReady ? <MenuSkeleton /> : (() => {
            const sections = controlRoom ? CONTROL_ROOM_SECTIONS : NAV_SECTIONS;
            const used = new Set<string>();
            return (
              <div className={collapsed ? "space-y-1.5" : "space-y-3 short:space-y-1.5"}>
                {sections.map((s) => {
                  const items = visibleGroups.filter((g) => s.keys.includes(g.key));
                  if (items.length === 0) return null;
                  items.forEach((g) => used.add(g.key));
                  return (
                    <div key={s.label} className="space-y-[3px]">
                      {!collapsed && s.label && (
                        <div className="px-2.5 pt-1 pb-1 text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground/75">
                          {s.label}
                        </div>
                      )}
                      {items.map((g) => (
                        <SidebarGroup key={g.key} group={g} collapsed={collapsed} isActive={isActive} groupActive={isGroupActive(g)} />
                      ))}
                    </div>
                  );
                })}
                {(() => {
                  const rest = visibleGroups.filter((g) => !used.has(g.key));
                  if (rest.length === 0) return null;
                  return (
                    <div className="space-y-[3px]">
                      {!collapsed && (
                        <div className="px-2.5 pt-1 pb-1 text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground/75">More</div>
                      )}
                      {rest.map((g) => (
                        <SidebarGroup key={g.key} group={g} collapsed={collapsed} isActive={isActive} groupActive={isGroupActive(g)} />
                      ))}
                    </div>
                  );
                })()}
              </div>
            );
          })()}
        </nav>

        <div className="p-4">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setCollapsed((v) => !v)}
            className={cn(
              "mx-auto mt-2 flex h-8 w-fit min-h-8 items-center justify-center gap-1.5 rounded-full px-3 text-[11px] font-semibold text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground",
              collapsed && "mt-1.5 h-8 w-8 min-w-8 p-0",
            )}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronsRight className="h-[18px] w-[18px]" /> : <><ChevronsLeft className="h-4 w-4" /> Collapse</>}
          </Button>
        </div>
      </aside>

      {/* Phone / native: Material small top app bar (title slides in from PageHeader on scroll). */}
      {mobileApp && (() => {
        const navRoots = new Set<string>([dashboardHref, "/admin/profile", "/admin/notifications", "/admin/my-attendance", "/admin/my-inventory", "/admin/my-training", "/admin/employee-dashboard", "/admin/field-dashboard", "/admin/hr/joiners"]);
        visibleGroups.forEach((g) => {
          if (g.to) navRoots.add(g.to);
          g.children?.forEach((c) => navRoots.add(c.to));
        });
        const showBack = !navRoots.has(pathname.replace(/\/+$/, "") || "/");
        const activeGroup = visibleGroups.find(isGroupActive);
        return (
          <MobileTopBar
            logoSrc={brandLogo.url}
            homeHref={dashboardHref}
            showBack={showBack}
            onBack={() => {
              if (window.history.length > 1) router.history.back();
              else navigate({ to: activeGroup?.to ?? activeGroup?.children?.[0]?.to ?? dashboardHref });
            }}
            fallbackTitle={activeGroup?.label}
            trailing={!frameReady ? null :
              <>
                <WorkDayCompanion mobile />
                {!isGuard && <QuickSearchButton className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-foreground outline-none transition-colors hover:bg-secondary active:bg-secondary focus-visible:ring-2 focus-visible:ring-ring" />}
                {(isSuperAdmin || roleKey === "leadership") && (
                  <ViewAsUserButton className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-foreground outline-none transition-colors hover:bg-secondary active:bg-secondary focus-visible:ring-2 focus-visible:ring-ring" />
                )}
                <NotificationBell triggerClassName="relative inline-grid h-12 w-12 shrink-0 aspect-square place-items-center rounded-full text-foreground outline-none transition-colors hover:bg-secondary active:bg-secondary focus-visible:ring-2 focus-visible:ring-ring" />
                <Link
                  to="/admin/profile"
                  aria-label="Profile"
                  className="grid h-12 w-12 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="relative grid h-8 w-8 place-items-center overflow-hidden rounded-full bg-brand-soft text-[12px] font-medium text-accent">
                    {me.photoUrl ? (
                      <img src={me.photoUrl} alt={me.fullName || "Profile"} className="absolute inset-0 h-full w-full object-cover object-center" />
                    ) : (
                      me.initials || "U"
                    )}
                  </span>
                </Link>
              </>
            }
          />
        );
      })()}





      {/* Main */}
      <main data-admin-scroll data-page-identity={pageIdentityFor(pathname).key} className={cn("relative z-10 min-h-0 min-w-0 flex-1 overflow-y-visible safe-x bg-background py-2 !pb-[var(--page-bottom,calc(82px+var(--safe-bottom)))] transition-[margin] duration-300 sm:px-6 sm:py-6 lg:min-h-[calc(100dvh-3.5rem)] lg:py-8 lg:pr-6 lg:!pb-[var(--page-bottom,88px)]", !nativeShell && "lg:mb-5 lg:mr-5 lg:mt-[84px] lg:min-h-[calc(100dvh-104px)] lg:rounded-[var(--r-outer)] lg:px-7 lg:py-7 lg:!pb-[88px]", mainOffset)}>


        <div className="mx-auto min-w-0 max-w-none">
          <div
            key={pathname}
            className={!movedRef.current ? undefined : pathname.startsWith("/admin/payroll/") ? "page-fade" : "page-enter"}
          >
            {isReady && user && !permsLoading && !leaving.current ? (
              <RoutePermissionGuard>
                <SaveConfirmGuard />
                <MyClientsBanner />
                <SmartListLayout key={pathname} />
                {pathname === "/admin/dashboard" || pathname === "/admin/field-dashboard" ? <MyDeploymentCard /> : null}
                <SettleGate><Outlet /></SettleGate>
              </RoutePermissionGuard>
            ) : (
              <div role="status" aria-label="Loading"><PageSkeleton /></div>
            )}
          </div>
        </div>
      </main>

      {isReady && user && !permsLoading ? <NotificationSlideIn /> : null}
      {isReady && user && !permsLoading ? <><DeploymentAlert /><DutyAlert /></> : null}
      {isFieldOfficer && isReady && user && !permsLoading ? <><VisitAlert /><NightRouteAlert /></> : null}
      {roleKey === "operations_manager" && isReady && user && !permsLoading ? <VisitAlert manager /> : null}
      {mobileApp && isReady && user && !permsLoading ? <><TaskAlert /><DriverVehicleAlert /></> : null}
      {isReady && user && isFieldOfficer ? <TravelRecorder /> : null}
      {isReady && user && !permsLoading ? <FirstLoginCode /> : null}
      {isReady && user && !permsLoading ? <HelpFinder mobile={mobileApp} sidebarWidth={collapsed ? 84 : 260} /> : null}
      {isReady && user && !permsLoading ? <AttendanceUploadTray mobile={mobileApp} /> : null}
      {isReady && user && !permsLoading && !isGuard ? <QuickSearch groups={visibleGroups} /> : null}

      {/* Phone / native: Material navigation bar + "More" sheet + FAB */}
      {mobileApp && (() => {
        const bottomItems: NavBarItem[] = (() => {
          if (isGuard) {
            const guardBottomKeys = isTemporaryGuard ? ["dashboard"] : ["dashboard", "my-inventory", "my-attendance", "training"];
            const word: Record<string, DutyKey> = { dashboard: "home", "my-inventory": "uniform", "my-attendance": "attendance", training: "training" };
            return guardGroups
              .filter((g) => guardBottomKeys.includes(g.key))
              .sort((a, b) => guardBottomKeys.indexOf(a.key) - guardBottomKeys.indexOf(b.key))
              .map((g) => ({
                key: g.key,
                label: dutyT(word[g.key]),
                icon: g.icon,
                to: g.to,
                active: isGroupActive(g),
              }));
          }
          // Build primary destinations in priority order, filtered by permissions.
          // FO (owner 16-Dec): Home, Attendance (their daily job), Site Visits, Employees + More.
          const priorityKeys = isFieldOfficer
            ? ["dashboard", "attendance", "field-sense", "employees"]
            // Finance works on invoices every day: it was two taps and a scroll away under "More".
            : controlRoom
            ? ["control-dashboard", "field-sense", "live-staff", "my-attendance", "employees"]
            : roleKey === "finance" || roleKey === "accounts"
            ? ["dashboard", "invoice", "payroll", "attendance", "employees"]
            : ["dashboard", "employees", "attendance", "payroll", "invoice", "inventory", "unit-manager", "tasks"];
          const cap = 4;
          const byKey = new Map(visibleGroups.map((g) => [g.key, g]));
          const picked: GroupItem[] = [];
          for (const k of priorityKeys) {
            const g = byKey.get(k);
            if (g && picked.length < cap) picked.push(g);
          }
          // Fallback: fill from remaining visibleGroups (skipped for FO to keep exactly 3)
          if (!isFieldOfficer) {
            for (const g of visibleGroups) {
              if (picked.length >= cap) break;
              if (!picked.find((p) => p.key === g.key)) picked.push(g);
            }
          }

          return picked.map((g) => ({
            key: g.key,
            // Officers do client visits there; "Radar" is the managers' word.
            label: isFieldOfficer && g.key === "field-sense" ? "Visits" : g.label,
            badge: isFieldOfficer && g.key === "field-sense" ? <NightNavBadge /> : undefined,
            icon: g.icon,
            to: g.to ?? g.children?.[0]?.to,
            active: isGroupActive(g),
          }));
        })();
        const moreItems: BottomNavMoreItem[] = isFieldOfficer
          ? [
              { key: "fo-dashboard", to: "/admin/field-dashboard", label: "Dashboard", icon: LayoutDashboard, active: isActive("/admin/field-dashboard") },
              { key: "fo-joiners", to: "/admin/hr/joiners", label: "New joiners", icon: UserPlus, active: isActive("/admin/hr/joiners") },
              { key: "fo-employees", to: "/admin/employees", label: "Employees", icon: Users, active: isActive("/admin/employees") },
              { key: "fo-attendance", to: "/admin/attendance", label: "Attendance", icon: ClipboardList, active: isActive("/admin/attendance") },
               { key: "fo-radar", to: "/admin/field-sense", label: "Site Visits", icon: MapPin, active: isActive("/admin/field-sense") && !isActive("/admin/field-sense/night-route") },
              { key: "fo-night", to: "/admin/field-sense/night-route", label: "Night Route", icon: MoonStar, active: isActive("/admin/field-sense/night-route") },
              { key: "fo-uniform", to: "/admin/inventory", label: "Uniform", icon: Boxes, active: isActive("/admin/inventory") },
              { key: "fo-my-attendance", to: "/admin/my-attendance", label: "My Attendance", icon: CalendarClock, active: isActive("/admin/my-attendance") },
              { key: "fo-training", to: "/admin/my-training", label: "Training", icon: GraduationCap, active: isActive("/admin/my-training") },
            ]
          : visibleGroups.flatMap((g) => {
              const to = g.to ?? g.children?.[0]?.to;
              return to ? [{ key: g.key, to, label: g.label, icon: g.icon, active: isGroupActive(g) }] : [];
            });
        const addMoreItem = (item: BottomNavMoreItem) => {
          if (!moreItems.some((entry) => entry.to === item.to)) moreItems.push(item);
        };
        if (hasSecondary && !isGuard) {
          addMoreItem({ key: "sec-dashboard", to: "/admin/employee-dashboard", label: "My Guard Dashboard", icon: LayoutGrid, active: isActive("/admin/employee-dashboard") });
          addMoreItem({ key: "sec-uniform", to: "/admin/my-inventory", label: "My Uniform", icon: Boxes, active: isActive("/admin/my-inventory") });
        }
        if (!isGuard) addMoreItem({ key: "profile", to: "/admin/profile", label: "My Profile", icon: Users, active: isActive("/admin/profile") });
        addMoreItem({ key: "my-attendance", to: "/admin/my-attendance", label: "My Attendance", icon: CalendarClock, active: isActive("/admin/my-attendance") });
        if (controlRoom) {
          addMoreItem({ key: "tasks", to: "/admin/tasks", label: "My Tasks", icon: ListTodo, active: isActive("/admin/tasks") });
          addMoreItem({ key: "training", to: "/admin/my-training", label: "Training", icon: GraduationCap, active: isActive("/admin/my-training") });
        }
        if (!isGuard) addMoreItem({ key: "notifications", to: "/admin/notifications", label: "Notifications", icon: Bell, active: isActive("/admin/notifications") });
        // "More" sheet: every module grouped like the desktop sidebar, then anything
        // reachable only from the phone menu (FO shortcuts, profile, notifications …).
        const bottomLeafKeys = new Set(
          bottomItems.filter((b) => !visibleGroups.find((g) => g.key === b.key)?.children?.length).map((b) => b.key),
        );
        const toMoreGroup = (g: GroupItem) => {
          const currentChild = currentNavPath((g.children ?? []).map((c) => c.to), isActive);
          return {
            key: g.key,
            label: g.label,
            icon: g.icon,
            to: g.to,
            active: isGroupActive(g),
            children: g.children?.map((c) => ({ key: c.to, label: c.label, icon: c.icon, to: c.to, search: c.search, active: c.to === currentChild })),
          };
        };
        const usedKeys = new Set<string>();
        const moreSections: MoreSection[] = NAV_SECTIONS.map((sec) => {
          const groupsIn = visibleGroups.filter((g) => sec.keys.includes(g.key));
          groupsIn.forEach((g) => usedKeys.add(g.key));
          return { label: sec.label, groups: groupsIn.filter((g) => !bottomLeafKeys.has(g.key)).map(toMoreGroup) };
        });
        const restGroups = visibleGroups.filter((g) => !usedKeys.has(g.key) && !bottomLeafKeys.has(g.key));
        if (restGroups.length) moreSections.push({ label: "More", groups: restGroups.map(toMoreGroup) });
        const covered = new Set<string>();
        visibleGroups.forEach((g) => {
          if (g.to) covered.add(g.to);
          g.children?.forEach((c) => covered.add(c.to));
        });
        bottomItems.forEach((b) => b.to && covered.add(b.to));
        const extras = moreItems.filter((m) => !covered.has(m.to));
        if (extras.length) {
          moreSections.push({
            label: "Shortcuts",
            groups: extras.map((m) => ({ key: m.key, label: m.label, icon: m.icon, to: m.to, active: m.active })),
          });
        }
        return (
          <>
            <MobileFab />
            <MobileNavBar
              loading={!frameReady}
              items={bottomItems}
              onMore={() => (isGuard ? window.dispatchEvent(new Event("radiant:help-open")) : setMobileOpen((open) => !open))}
              moreActive={isGuard ? false : mobileOpen}
              moreAs={isGuard ? { label: dutyT("help"), icon: CircleHelp } : undefined}
            />
            {!isGuard && (
              <MobileMoreSheet
                open={mobileOpen}
                onOpenChange={setMobileOpen}
                sections={moreSections.filter((sec) => sec.groups.length > 0)}
                account={{
                  name: me.fullName || (user?.phone ? maskPhone(user.phone) : "Account"),
                  subtitle: me.designation || user?.role?.replace("_", " ") || "",
                  photoUrl: me.photoUrl,
                  initials: me.initials,
                  isDark: themeMounted && theme === "dark",
                  onToggleTheme: toggleTheme,
                  onLogout: handleLogout,
                }}
              />
            )}
          </>
        );
      })()}
    </div>
    </TooltipProvider>
  );
}

/** Reference top bar: the active module's pages as pills (blue = current page). */
function TopModulePills({
  groups,
  isActive,
  isGroupActive,
}: {
  groups: GroupItem[];
  isActive: (path: string) => boolean;
  isGroupActive: (g: GroupItem) => boolean;
}) {
  const t = useT();
  const active = groups.find(isGroupActive);
  // Module with pages → its pages as pills. Single-page entries (Dashboard, Tasks …) →
  // the personal "Menu" set as pills, like the reference's Dashboard · Analytics · Invoice row.
  const MENU_KEYS = ["dashboard", "morning-brief", "tasks", "my-attendance", "my-inventory", "training"];
  const menuPills = groups
    .filter((g) => MENU_KEYS.includes(g.key) && g.to && !g.children?.length)
    .map((g) => ({ to: g.to as string, label: g.label }));
  const items: Array<{ to: string; label: string; search?: Record<string, unknown> }> = active?.children?.length
    ? active.children.map((c) => ({ to: c.to, label: c.label, search: c.search }))
    : active && MENU_KEYS.includes(active.key)
      ? menuPills
      : active?.to
        ? [{ to: active.to, label: active.label }]
        : [];
  if (items.length === 0) return <div className="min-w-0 flex-1" />;
  // Longest matching path wins so "/admin/attendance" does not also light up on a child page.
  const current = currentNavPath(items.map((i) => i.to), isActive);
  return (
    <nav aria-label={active ? t(active.label) : "Module"} className="scrollbar-hide flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-48px),transparent)]">
      {items.map((i) => {
        const on = current === i.to;
        return (
          <Link
            key={i.to}
            to={i.to}
            search={i.search as never}
            aria-current={on ? "page" : undefined}
            className={cn(
              "shrink-0 whitespace-nowrap rounded-full px-5 py-3 text-[14px] font-medium leading-none transition-colors",
              on ? "bg-accent text-accent-foreground" : "bg-secondary text-foreground hover:bg-secondary/70",
            )}
          >
            {t(i.label)}
          </Link>
        );
      })}
    </nav>
  );
}

function SidebarGroup({
  group,
  collapsed,
  isActive,
  groupActive,
}: {
  group: GroupItem;
  collapsed: boolean;
  isActive: (p: string) => boolean;
  groupActive: boolean;
}) {
  const [open, setOpen] = useState(groupActive);
  const Icon = group.icon;
  const t = useT();
  const currentChild = currentNavPath((group.children ?? []).map((c) => c.to), isActive);

  useEffect(() => {
    if (groupActive) setOpen(true);
  }, [groupActive]);

  const itemBase =
    "group relative flex w-full items-center gap-3 rounded-full px-4 py-[11px] text-[14px] font-normal transition-colors short:py-[7px]";
  const itemIdle = "text-foreground/80 hover:bg-secondary hover:text-foreground";
  const itemActive = "bg-ink text-ink-foreground";

  const iconSpanBase = "grid h-6 w-6 shrink-0 place-items-center transition-colors";
  const iconSpanActive = "text-ink-foreground";
  const iconSpanIdle = "text-foreground/55 group-hover:text-foreground";
  // Collapsed rail: item is a perfect circle, active state is a solid white circle
  const collapsedItem = "h-11 w-11 mx-auto justify-center rounded-full p-0";
  const collapsedIcon =
    "grid h-11 w-11 place-items-center rounded-full transition-all duration-200";
  const collapsedIconActive =
    "bg-ink text-ink-foreground shadow-[0_10px_24px_-10px_rgba(15,23,42,0.55)]";
  const collapsedIconIdle =
    "text-foreground/60 hover:bg-foreground/[0.06] hover:text-foreground";

  if (!group.children || group.children.length === 0) {
    const link = (
      <Link
        to={group.to!}
        onClick={() => group.to === "/admin/attendance" && openOnThisMonth("attendance")}
        aria-label={collapsed ? group.label : undefined}
        data-tip={!collapsed && group.hint ? t(group.hint) : undefined}
        data-no-tip={collapsed || !group.hint ? true : undefined}
        className={
          collapsed
            ? cn(collapsedIcon, "mx-auto", groupActive ? collapsedIconActive : collapsedIconIdle)
            : cn(itemBase, groupActive ? itemActive : itemIdle)
        }
      >
        {collapsed ? (
          <Icon className="h-[18px] w-[18px]" />
        ) : (
          <>
            <span className={cn(iconSpanBase, groupActive ? iconSpanActive : iconSpanIdle)}>
              <Icon className="h-4 w-4" />
            </span>
            <span className="truncate">{t(group.label)}</span>
          </>
        )}
      </Link>
    );
    if (!collapsed) return link;
    return (
      <Tooltip>
        <TooltipTrigger asChild>{link}</TooltipTrigger>
        <TooltipContent side="right" sideOffset={10} className="font-medium">
          {t(group.label)}
          {group.hint && <span className="block text-xs font-normal opacity-75">{t(group.hint)}</span>}
        </TooltipContent>
      </Tooltip>
    );
  }

  if (collapsed) {
    return (
      <CollapsedGroupPopover
        group={group}
        groupActive={groupActive}
        isActive={isActive}
        itemBase={itemBase}
        itemIdle={itemIdle}
        itemActive={itemActive}
        iconSpanBase={iconSpanBase}
        iconSpanIdle={iconSpanIdle}
        iconSpanActive={iconSpanActive}
        Icon={Icon}
      />
    );
  }

  return (
    <div>
      {group.to ? (
        <div className={cn(itemBase, "gap-1 pr-[11px]", groupActive ? itemActive : itemIdle)}>
          <Link
            to={group.to}
            className="flex min-w-0 flex-1 items-center gap-3"
          >
            <span className={cn(iconSpanBase, groupActive ? iconSpanActive : iconSpanIdle)}>
              <Icon className="h-4 w-4" />
            </span>
            <span className="flex-1 truncate text-left">{t(group.label)}</span>
          </Link>
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((v) => !v); }}
            aria-label={open ? "Collapse" : "Expand"}
            className="grid h-6 w-6 place-items-center rounded-md hover:bg-foreground/10"
          >
            <ChevronDown className={cn("h-3.5 w-3.5 opacity-60 transition-transform", open ? "rotate-0" : "-rotate-90")} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className={cn(itemBase, groupActive ? itemActive : itemIdle)}
        >
          <span className={cn(iconSpanBase, groupActive ? iconSpanActive : iconSpanIdle)}>
            <Icon className="h-4 w-4" />
          </span>
          <span className="flex-1 truncate text-left">{t(group.label)}</span>
          <ChevronDown className={cn("h-3.5 w-3.5 opacity-50 transition-transform", open ? "rotate-0" : "-rotate-90")} />
        </button>
      )}
      {open && (
        <div className="mt-0.5 ml-[22px] space-y-0.5 border-l border-border pl-3">
          {group.children.map((c) => {
            const a = c.to === currentChild;
            return (
              <Link
                key={c.to}
                to={c.to}
                search={c.search as never}
                className={cn(
                  "relative flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium transition-colors",
                  a
                    ? "bg-foreground/[0.07] text-foreground font-semibold"
                    : "text-foreground/60 hover:bg-foreground/[0.05] hover:text-foreground",
                )}
              >
                <c.icon className="h-3.5 w-3.5 opacity-70" />
                <span className="truncate">{t(c.label)}</span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

function MobileGroup({
  group,
  isActive,
  isGroupActive,
}: {
  group: GroupItem;
  isActive: (p: string) => boolean;
  isGroupActive: boolean;
}) {
  const [open, setOpen] = useState(false);
  const Icon = group.icon;
  const t = useT();
  const currentChild = currentNavPath((group.children ?? []).map((c) => c.to), isActive);
  if (!group.children || group.children.length === 0) {
    return (
      <Link
        to={group.to!}
        className={cn(
          "flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors",
          isGroupActive
            ? "bg-[color-mix(in_oklab,var(--accent)_12%,white)] text-accent ring-1 ring-[color-mix(in_oklab,var(--accent)_30%,transparent)]"
            : "text-foreground hover:bg-accent/10 hover:text-accent",
        )}
      >
        <Icon className="h-4 w-4" />
        {t(group.label)}
      </Link>
    );
  }
  return (
    <div>
      {group.to ? (
        <div
          className={cn(
            "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors",
            isGroupActive
              ? "bg-[color-mix(in_oklab,var(--accent)_12%,white)] text-accent ring-1 ring-[color-mix(in_oklab,var(--accent)_30%,transparent)]"
              : "text-foreground hover:bg-accent/10 hover:text-accent",
          )}
        >
          <Link to={group.to} className="flex min-w-0 flex-1 items-center gap-3">
            <Icon className="h-4 w-4" />
            <span className="flex-1 truncate text-left">{t(group.label)}</span>
          </Link>
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((v) => !v); }}
            aria-label={open ? "Collapse" : "Expand"}
            className="grid h-7 w-7 place-items-center rounded-md hover:bg-foreground/10"
          >
            <ChevronDown className={cn("h-4 w-4 transition-transform", open ? "rotate-0" : "-rotate-90")} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className={cn(
            "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors",
            isGroupActive
              ? "bg-[color-mix(in_oklab,var(--accent)_12%,white)] text-accent ring-1 ring-[color-mix(in_oklab,var(--accent)_30%,transparent)]"
              : "text-foreground hover:bg-accent/10 hover:text-accent",
          )}
        >
          <Icon className="h-4 w-4" />
          <span className="flex-1 text-left">{t(group.label)}</span>
          <ChevronDown className={cn("h-4 w-4 transition-transform", open ? "rotate-0" : "-rotate-90")} />
        </button>
      )}
      {open && (
        <div className="mt-1 space-y-0.5 pl-4">
          {group.children.map((c) => {
            const a = c.to === currentChild;
            return (
              <Link
                key={c.to}
                to={c.to}
                search={c.search as never}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors",
                  a
                    ? "bg-[color-mix(in_oklab,var(--accent)_10%,white)] text-accent ring-1 ring-[color-mix(in_oklab,var(--accent)_25%,transparent)]"
                    : "text-foreground/80 hover:bg-accent/10 hover:text-accent",
                )}
              >
                <c.icon className="h-4 w-4 opacity-80" />
                <span className="truncate">{t(c.label)}</span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

function CollapsedGroupPopover({
  group,
  groupActive,
  isActive,
  itemBase,
  itemIdle,
  itemActive,
  iconSpanBase,
  iconSpanIdle,
  iconSpanActive,
  Icon,
}: {
  group: GroupItem;
  groupActive: boolean;
  isActive: (p: string) => boolean;
  itemBase: string;
  itemIdle: string;
  itemActive: string;
  iconSpanBase: string;
  iconSpanIdle: string;
  iconSpanActive: string;
  Icon: GroupItem["icon"];
}) {
  const [open, setOpen] = useState(false);
  const t = useT();
  const currentChild = currentNavPath((group.children ?? []).map((c) => c.to), isActive);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(false), 120);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t(group.label)}
          aria-expanded={open}
          onMouseEnter={() => {
            cancelClose();
            setOpen(true);
          }}
          onMouseLeave={scheduleClose}
          onFocus={() => {
            cancelClose();
            setOpen(true);
          }}
          onBlur={scheduleClose}
          className={cn(
            "mx-auto grid h-11 w-11 place-items-center rounded-full transition-all duration-200",
            groupActive
              ? "bg-ink text-ink-foreground shadow-[0_10px_24px_-10px_rgba(15,23,42,0.55)]"
              : "text-foreground/60 hover:bg-foreground/[0.06] hover:text-foreground",
          )}
        >
          <Icon className="h-[18px] w-[18px]" />
        </button>
      </PopoverTrigger>
      {group.children && (
        <PopoverContent
          side="right"
          align="start"
          sideOffset={12}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="w-60 rounded-2xl border border-border/50 bg-card/95 p-2 shadow-2xl backdrop-blur-xl"
        >
          <div className="mb-1 px-2 py-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
            {t(group.label)}
          </div>
          <div className="space-y-0.5">
            {group.children.map((c) => {
              const a = c.to === currentChild;
              return (
                <Link
                  key={c.to}
                  to={c.to}
                  search={c.search as never}
                  onClick={() => setOpen(false)}
                  className={cn(
                    "flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors",
                    a
                      ? "bg-accent/10 text-accent"
                      : "text-foreground/80 hover:bg-accent/10 hover:text-accent",
                  )}
                >
                  <c.icon className="h-4 w-4" />
                  <span className="truncate">{t(c.label)}</span>
                </Link>
              );
            })}
          </div>
        </PopoverContent>
      )}
    </Popover>

  );
}

function MyClientsBanner() {
  const mine = useMineFilter();
  const navigate = useNavigate();
  if (!mine) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-sm text-foreground">
      <span>Showing only your clients and their people.</span>
      <button
        type="button"
        className="font-medium text-primary hover:underline"
        onClick={() => navigate({ to: ".", search: ((prev: Record<string, unknown>) => { const { mine: _m, ...rest } = prev ?? {}; return rest; }) as never })}
      >
        Show all
      </button>
    </div>
  );
}
