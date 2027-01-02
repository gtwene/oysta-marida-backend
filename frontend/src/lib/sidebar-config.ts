import { getApiUrl } from "./auth-client";

export type SidebarSection = "MANAGEMENT" | "OPERATIONS";

export type SidebarIconName =
  | "home"
  | "chart"
  | "calendar"
  | "wallet"
  | "scissors"
  | "alert"
  | "shield"
  | "users"
  | "grid"
  | "box"
  | "receive"
  | "cut"
  | "clipboard"
  | "transfer"
  | "check"
  | "cash"
  | "trash";

export interface SidebarMenuItem {
  href: string;
  label: string;
  icon: SidebarIconName;
  section: SidebarSection;
  order: number;
  visible: boolean;
  requiredPermission: string | null;
  allowedRoles: string[];
}

export const SIDEBAR_CONFIG_CACHE_KEY = "oysta_sidebar_config";
export const SIDEBAR_UPDATED_EVENT = "oysta:sidebar-updated";

export const DEFAULT_SIDEBAR_ITEMS: SidebarMenuItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "chart", section: "MANAGEMENT", order: 0, visible: true, requiredPermission: null, allowedRoles: [] },
  { href: "/dashboard/inventory", label: "Every Item in Store & Bar", icon: "box", section: "MANAGEMENT", order: 1, visible: true, requiredPermission: "reports:read", allowedRoles: [] },
  { href: "/dashboard/margins", label: "Every Dish & Drink Profit Margin", icon: "cash", section: "MANAGEMENT", order: 2, visible: true, requiredPermission: "reports:read", allowedRoles: [] },
  { href: "/reports/historical", label: "Historical Reports", icon: "calendar", section: "MANAGEMENT", order: 3, visible: true, requiredPermission: "reports:read", allowedRoles: [] },
  { href: "/finance", label: "Finance & Payables", icon: "wallet", section: "MANAGEMENT", order: 4, visible: true, requiredPermission: "finance:clear", allowedRoles: [] },
  { href: "/costing/butchery", label: "Bulk Yield & Margin", icon: "scissors", section: "MANAGEMENT", order: 5, visible: true, requiredPermission: "reports:read", allowedRoles: [] },
  { href: "/exceptions", label: "Exceptions & Approvals", icon: "alert", section: "MANAGEMENT", order: 6, visible: true, requiredPermission: "approvals:read", allowedRoles: [] },
  { href: "/audit", label: "Audit Trail", icon: "shield", section: "MANAGEMENT", order: 7, visible: true, requiredPermission: "audit:read", allowedRoles: [] },
  { href: "/admin/users", label: "Users & Locations", icon: "users", section: "MANAGEMENT", order: 8, visible: true, requiredPermission: "admin:users", allowedRoles: [] },
  { href: "/ops/availability", label: "Check Food Availability", icon: "check", section: "OPERATIONS", order: 9, visible: true, requiredPermission: "availability:read", allowedRoles: [] },
  { href: "/ops/stock", label: "Stock Chain & Daily", icon: "box", section: "OPERATIONS", order: 10, visible: true, requiredPermission: null, allowedRoles: [] },
  { href: "/inventory/items", label: "Stock Items (Add/Edit)", icon: "clipboard", section: "OPERATIONS", order: 11, visible: true, requiredPermission: "masters:write", allowedRoles: [] },
  { href: "/ops/receive", label: "Receive Goods (GRN)", icon: "receive", section: "OPERATIONS", order: 12, visible: true, requiredPermission: "receipts:create", allowedRoles: [] },
  { href: "/ops/portioning", label: "Portion / Break Down", icon: "cut", section: "OPERATIONS", order: 13, visible: true, requiredPermission: "transfers:create", allowedRoles: [] },
  { href: "/ops/requisitions", label: "Request Items", icon: "clipboard", section: "OPERATIONS", order: 14, visible: true, requiredPermission: "stockouts:create", allowedRoles: [] },
  { href: "/ops/transfer", label: "Transfer / Store Issue", icon: "transfer", section: "OPERATIONS", order: 15, visible: true, requiredPermission: "transfers:create", allowedRoles: [] },
  { href: "/ops/count", label: "Blinded Stock Count", icon: "check", section: "OPERATIONS", order: 16, visible: true, requiredPermission: "counts:create", allowedRoles: [] },
  { href: "/ops/sales", label: "Daily Sales Close", icon: "cash", section: "OPERATIONS", order: 17, visible: true, requiredPermission: "sales:create", allowedRoles: [] },
  { href: "/ops/waste", label: "Record Wastage", icon: "trash", section: "OPERATIONS", order: 18, visible: true, requiredPermission: "waste:create", allowedRoles: [] },
  { href: "/ops/stockouts", label: "Daily Check & Stockouts", icon: "alert", section: "OPERATIONS", order: 19, visible: true, requiredPermission: "stockouts:create", allowedRoles: [] },
];

function normalizeLegacyHref(href: string): string {
  if (href === "/tablet") return "/ops";
  if (href.startsWith("/tablet/")) return `/ops${href.slice("/tablet".length)}`;
  return href;
}

export function getCachedSidebarConfig(): SidebarMenuItem[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_CONFIG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const normalized = (parsed as SidebarMenuItem[]).map((item) => ({
      ...item,
      href: normalizeLegacyHref(item.href),
    }));
    const legacyOpsRoles = normalized
      .filter((i) => i.href === "/ops")
      .flatMap((i) => i.allowedRoles ?? []);
    return normalized
      .filter((i) => i.href !== "/ops")
      .map((i) =>
        i.href === "/dashboard" && legacyOpsRoles.length > 0
          ? {
              ...i,
              requiredPermission: null,
              allowedRoles: Array.from(new Set([...(i.allowedRoles ?? []), ...legacyOpsRoles])),
            }
          : i.href === "/dashboard"
            ? { ...i, requiredPermission: null }
            : i,
      );
  } catch {
    return null;
  }
}

export function saveCachedSidebarConfig(items: SidebarMenuItem[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SIDEBAR_CONFIG_CACHE_KEY, JSON.stringify(items));
    window.dispatchEvent(new Event(SIDEBAR_UPDATED_EVENT));
  } catch {
    // ignore storage errors
  }
}

export async function fetchSidebarConfig(token: string): Promise<SidebarMenuItem[] | null> {
  try {
    const res = await fetch(`${getApiUrl()}/api/v1/auth/sidebar-config`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { items?: SidebarMenuItem[] };
    if (!Array.isArray(data.items) || data.items.length === 0) return null;
    saveCachedSidebarConfig(data.items);
    return data.items;
  } catch {
    return null;
  }
}
