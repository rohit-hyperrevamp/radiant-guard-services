import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  HeadContent,
  Scripts,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState, type JSX } from "react";

import appCss from "../styles.css?url";
import mobileAppCss from "../styles/mobile-app.css?url";
import overlaysCss from "../styles/overlays.css?url";
import glassCss from "../styles/glass.css?url";
import perfLiteCss from "../styles/perf-lite.css?url";

declare const __STYLE_VERSION__: string;
const v = (href: string) => `${href}${href.includes("?") ? "&" : "?"}v=${typeof __STYLE_VERSION__ === "string" ? __STYLE_VERSION__ : "dev"}`;
import favicon from "../assets/radiant-logo-48.png.asset.json";
import touchIcon from "../assets/radiant-logo-192.png.asset.json";
import { Button } from "@/components/ui/button";
import { ConfirmProvider } from "@/components/ConfirmProvider";
import { Toaster } from "@/components/ui/sonner";
import { HapticsHost } from "@/components/HapticsHost";
import { FileViewerProvider } from "@/components/FileViewer";
import { ExportProgressHost } from "@/components/ExportProgress";
import { LanguageProvider } from "@/lib/i18n";
import { initNative } from "@/lib/native";
import { useBackClosesLayer } from "@/lib/back-closes-layer";
import { onSessionRecovered } from "@/lib/supabase-ready";
import { createPortalCache } from "@/lib/portal-cache";
import { supabase } from "@/integrations/supabase/client";
import { setPushRouter } from "@/lib/push-deeplink";
import { checkEmploymentAccess } from "@/lib/auth";
import { changedTables, frameBatch, labelTable } from "@/lib/dom-batch";
import { watchEmployment } from "@/lib/employment-watch";

import { NativeAppLock } from "@/components/NativeAppLock";
import { OfflineWait, useErrorRecovery } from "@/components/ErrorRecovery";
import { startSmoothScroll } from "@/lib/smooth-scroll";
import { TEXT_FIT_BOOT } from "@/lib/text-fit";
import { onPerfChange, PERF_BOOT, watchDevicePerf } from "@/lib/device-perf";
import { watchFrames } from "@/lib/frame-watch";
import { isClientPortalPath } from "@/lib/client-portal-path";


function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-2xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

// Not needed to draw the first screen: they load right after it, so everyone's first download stays small
// (the "View as user" banner alone brought zod, the select menu and the date library).
// A part that fails to load (offline, older release) must not break the page around it.
const nothing: () => { default: () => JSX.Element | null } = () => ({ default: () => null });
const ImpersonationBanner = lazy(() => import("@/components/ImpersonationControls").then((m) => ({ default: m.ImpersonationBanner }), nothing));
const ExportChooser = lazy(() => import("@/components/ExportChooser").then((m) => ({ default: m.ExportChooser }), nothing));

function LateParts() {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return ready ? <Suspense fallback={null}><ExportChooser /></Suspense> : null;
}

function ErrorComponent({ error, reset }: import("@tanstack/react-router").ErrorComponentProps) {
  const recovery = useErrorRecovery(error, reset);
  const reloading = recovery !== "show";
  if (recovery === "offline" && typeof navigator !== "undefined" && !navigator.onLine) return <OfflineWait />;

  if (reloading) {
    // Reload in progress: show a quiet loader, never the error card (it flashed in the phone app).
    return (
      <div className="flex min-h-screen items-center justify-center bg-background" aria-busy="true">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 pt-12">
      {/* Keep "Back to my view" reachable when an admin's View-as page crashes. */}
      <Suspense fallback={null}><ImpersonationBanner /></Suspense>
      <div role="alert" className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong while opening this page. Try again, or go back to your dashboard.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button
            onClick={() => {
              window.location.reload();
            }}
          >
            Try again
          </Button>
          <a
            href="/admin/dashboard"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go to dashboard
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
      { name: "format-detection", content: "telephone=no" },
      { name: "theme-color", content: "#f1f1f1" },
      { title: "Radiant Guard Services" },
      { name: "description", content: "Secure portal for Radiant Guard Services Pvt. Ltd." },
      { name: "author", content: "Radiant Guard Services" },
      { property: "og:title", content: "Radiant Guard Services" },
      { property: "og:description", content: "Secure portal for Radiant Guard Services Pvt. Ltd." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:site", content: "@HyperRevamp" },
      { name: "radiant-build", content: "2026-12-01-sync-check" },
    ],
    links: [
      { rel: "icon", type: "image/png", sizes: "48x48", href: favicon.url },
      { rel: "apple-touch-icon", sizes: "192x192", href: touchIcon.url },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Geist:wght@300..700&display=swap",
      },
      {
        rel: "stylesheet",
        href: v(appCss),
      },
      // Loaded after the main sheet so the native-app phone layer and pop-up rules win the cascade.
      { rel: "stylesheet", href: v(overlaysCss) },
      { rel: "stylesheet", href: v(mobileAppCss) },
      { rel: "stylesheet", href: v(glassCss) },
      // Weak devices only: no blur, no decorative motion (html[data-perf="lite"]).
      { rel: "stylesheet", href: v(perfLiteCss) },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

const THEME_BOOT = `(function(){try{var t=localStorage.getItem("radiant.theme");var d=t==="dark";var r=document.documentElement;if(d)r.classList.add("dark");r.style.colorScheme=d?"dark":"light";r.style.backgroundColor=d?"#0e0e0f":"#f1f1f1";var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",d?"#0e0e0f":"#f1f1f1");}catch(e){}})();${PERF_BOOT}${TEXT_FIT_BOOT}`;

// Right after a deploy the new page can arrive a few seconds before its /assets files reach the
// edge; those 404s are uncached, so one delayed reload heals the page instead of leaving it blank.
const ASSET_RETRY = `(function(){var K="radiant.assetRetry";function heal(){try{var l=+sessionStorage.getItem(K)||0;if(Date.now()-l<60000)return;sessionStorage.setItem(K,String(Date.now()));}catch(e){return;}setTimeout(function(){location.reload();},3000);}window.addEventListener("error",function(e){var t=e&&e.target;var u=t&&(t.src||t.href)||"";if(t&&(t.tagName==="SCRIPT"||t.tagName==="LINK")&&u.indexOf("/assets/")>-1)heal();},true);window.addEventListener("unhandledrejection",function(e){var m=String(e&&e.reason&&(e.reason.message||e.reason)||"");if(/dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(m))heal();});})();`;

function RootShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Apply the saved theme before the first paint, so a reload never flashes light in dark mode. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
        <script dangerouslySetInnerHTML={{ __html: ASSET_RETRY }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

/** The client login (/client) gets none of the staff app: no staff session, cache, checks or menus. */
function RootComponent() {
  const clientPortal = useRouterState({ select: (s) => isClientPortalPath(s.location.pathname) });
  return clientPortal ? <Outlet /> : <StaffRoot />;
}

function StaffRoot() {
  const { queryClient } = Route.useRouteContext();
  const [cacheReady, setCacheReady] = useState(false);

  const router = useRouter();

  // Weak device / slow internet flags (set before first paint by PERF_BOOT) follow the connection.
  useEffect(() => watchDevicePerf(), []);
  useEffect(() => watchFrames(), []);

  // Smooth wheel scrolling on computers; phones keep native momentum.
  useEffect(() => {
    let turn = 0;
    let stop: (() => void) | undefined;
    const start = () => {
      const mine = ++turn;
      stop?.();
      stop = undefined;
      void startSmoothScroll().then((s) => {
        if (mine === turn) stop = s;
        else s();
      });
    };
    start();
    const off = onPerfChange(start);
    return () => {
      turn++;
      off();
      stop?.();
    };
  }, []);

  // Notification taps navigate in-app through the router (never a hard page
  // load), so an unknown deep link falls back to home instead of a 404 page.
  useEffect(() => {
    setPushRouter(router);
  }, [router]);

  useBackClosesLayer();

  // Initialise Capacitor plugins on native (no-op on web).
  useEffect(() => {
    void initNative();
  }, []);

  // Restore only reviewed reference data after the real identity is known.
  // Children mount afterwards, eliminating the duplicate opening refetch.
  useEffect(() => {
    let cancelled = false;
    let cache: ReturnType<typeof createPortalCache> | undefined;
    try { cache = createPortalCache(queryClient, window.sessionStorage); } catch { /* Private mode. */ }
    let authEventSeen = false;
    let previousOwner: string | null = null;
    const applySession = (owner: string | null) => {
      if (cancelled) return;
      if (!cache && previousOwner !== owner) queryClient.clear();
      previousOwner = owner;
      cache?.setOwner(owner);
      setCacheReady(true);
    };
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      authEventSeen = true;
      applySession(session?.user.id ?? null);
    });
    void supabase.auth.getSession().then(({ data }) => {
      if (!authEventSeen) applySession(data.session?.user.id ?? null);
    }).catch(() => { if (!authEventSeen) applySession(null); });
    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
      cache?.dispose();
    };
  }, [queryClient]);

  // An expired token is recovered in the background while the user stays on
  // screen. Anything fetched during that gap came back empty (zeros), so
  // refetch once the session is back instead of keeping those zeros cached.
  useEffect(() => onSessionRecovered(() => void queryClient.invalidateQueries()), [queryClient]);

  // One device-level check, never a per-page/per-row subscription.
  useEffect(() => {
    let disposed = false;
    const stop = watchEmployment(async () => {
      const allowed = await checkEmploymentAccess();
      if (!allowed && !disposed) {
        queryClient.clear();
        window.location.replace("/login");
      }
    });
    return () => {
      disposed = true;
      stop();
    };
  }, [queryClient]);



  // Promote any [title] into [data-tip] (to suppress the slow native tooltip)
  // and render a portal-mounted floating pill on hover/focus. Using a fixed
  // portal element guarantees the pill escapes any overflow:hidden container
  // (tables, cards, scroll wrappers) — pure CSS ::after tooltips do not.
  useEffect(() => {
    if (typeof window === "undefined") return;

    const promoteEl = (el: HTMLElement) => {
      if (el.hasAttribute("title")) {
        if (el.hasAttribute("data-no-tip")) {
          el.removeAttribute("title");
        } else {
          const t = el.getAttribute("title");
          if (t) {
            el.setAttribute("data-tip", t);
            el.removeAttribute("title");
          }
        }
      }
      if (
        !el.hasAttribute("data-tip") &&
        !el.hasAttribute("data-no-tip") &&
        (el.tagName === "BUTTON" || el.tagName === "A") &&
        el.hasAttribute("aria-label") &&
        (el.textContent ?? "").trim().length === 0
      ) {
        const label = el.getAttribute("aria-label");
        if (label) el.setAttribute("data-tip", label);
      }
    };

    const promote = (root: ParentNode) => {
      if ((root as HTMLElement).nodeType === 1) promoteEl(root as HTMLElement);
      root
        .querySelectorAll<HTMLElement>("[title], button[aria-label], a[aria-label]")
        .forEach(promoteEl);
    };

    promote(document.body);
    const batch = frameBatch<Element>((changed) => {
      changed.forEach((el) => {
        if (el.isConnected) promote(el);
      });
    });
    const retitled = frameBatch<HTMLElement>((changed) =>
      changed.forEach((el) => {
        if (el.hasAttribute("data-no-tip")) {
          el.removeAttribute("title");
          el.removeAttribute("data-tip");
          return;
        }
        const t = el.getAttribute("title");
        if (t) {
          el.setAttribute("data-tip", t);
          el.removeAttribute("title");
        }
        // NOTE: do not remove data-tip when title disappears — our own
        // promotion removes title and would otherwise wipe the tooltip.
      }),
    );
    const obs = new MutationObserver((muts) => {
      // The element under the tooltip was removed (menu closed, row re-rendered): no mouseout fires.
      if (current && !current.isConnected) hide();
      for (const m of muts) {
        m.addedNodes.forEach((n) => {
          if (n.nodeType === 1) batch.add(n as Element);
        });
        if (m.type === "attributes" && m.target.nodeType === 1) retitled.add(m.target as HTMLElement);
      }
    });
    obs.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["title"],
    });

    // ---- portal pill ----------------------------------------------------
    const pill = document.createElement("div");
    pill.setAttribute("role", "tooltip");
    pill.style.cssText = [
      "position:fixed",
      "z-index:99999",
      "pointer-events:none",
      "padding:4px 8px",
      "border-radius:6px",
      "background:oklch(0.18 0.02 260)",
      "color:oklch(0.99 0 0)",
      "font-size:11px",
      "font-weight:500",
      "line-height:1.2",
      "letter-spacing:0.01em",
      "box-shadow:0 6px 18px -6px rgba(0,0,0,0.35)",
      "white-space:nowrap",
      "max-width:280px",
      "opacity:0",
      "transform:translate(-50%,4px)",
      "transition:opacity .12s ease-out, transform .12s ease-out",
      "top:-9999px",
      "left:-9999px",
    ].join(";");
    document.body.appendChild(pill);

    let current: HTMLElement | null = null;
    let showTimer: number | null = null;

    const place = (target: HTMLElement) => {
      const r = target.getBoundingClientRect();
      // A dropdown option that closed before the delay elapsed is detached (rect 0,0): placing
      // it pinned its label to the top-left corner ("12 h", "PUNE", "Damaged / torn" stuck there).
      if (!target.isConnected || (r.width === 0 && r.height === 0)) {
        hide();
        return;
      }
      const label = target.getAttribute("data-tip") ?? "";
      pill.textContent = label;
      // measure
      pill.style.opacity = "0";
      pill.style.top = "0px";
      pill.style.left = "0px";
      pill.style.transform = "translate(-50%, 4px)";
      const pw = pill.offsetWidth;
      const ph = pill.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let top = r.bottom + 8;
      let placeAbove = false;
      if (top + ph > vh - 8) {
        top = r.top - ph - 8;
        placeAbove = true;
      }
      let left = r.left + r.width / 2;
      const halfW = pw / 2;
      if (left - halfW < 8) left = halfW + 8;
      if (left + halfW > vw - 8) left = vw - halfW - 8;
      pill.style.top = `${top}px`;
      pill.style.left = `${left}px`;
      pill.style.transform = placeAbove
        ? "translate(-50%, -4px)"
        : "translate(-50%, 4px)";
      requestAnimationFrame(() => {
        pill.style.opacity = "1";
        pill.style.transform = "translate(-50%, 0)";
      });
    };

    const hide = () => {
      if (!current && showTimer === null && pill.style.opacity === "0") return;
      current = null;
      if (showTimer) {
        window.clearTimeout(showTimer);
        showTimer = null;
      }
      pill.style.opacity = "0";
      pill.style.top = "-9999px";
      pill.style.left = "-9999px";
    };

    const findTip = (start: EventTarget | null): HTMLElement | null => {
      let el = start as HTMLElement | null;
      while (el && el.nodeType === 1) {
        if (el.hasAttribute?.("data-tip") && !el.hasAttribute("data-no-tip")) return el;
        el = el.parentElement;
      }
      return null;
    };

    const onOver = (e: Event) => {
      const tip = findTip(e.target);
      if (!tip || tip === current) return;
      // Typing in a box must not cover the text under it: its tip shows only when a mouse rests on it.
      if (tip.matches("input, textarea") && (e.type === "focusin" || window.matchMedia("(hover: none)").matches)) return;
      current = tip;
      if (showTimer) window.clearTimeout(showTimer);
      showTimer = window.setTimeout(() => place(tip), 120);
    };
    const onOut = (e: Event) => {
      const tip = findTip(e.target);
      if (!tip) return;
      const next = (e as MouseEvent).relatedTarget as Node | null;
      if (next && tip.contains(next)) return;
      hide();
    };
    const onScroll = () => hide();

    document.addEventListener("mouseover", onOver, true);
    document.addEventListener("mouseout", onOut, true);
    document.addEventListener("focusin", onOver, true);
    document.addEventListener("focusout", onOut, true);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", hide);

    return () => {
      obs.disconnect();
      batch.stop();
      retitled.stop();
      document.removeEventListener("mouseover", onOver, true);
      document.removeEventListener("mouseout", onOut, true);
      document.removeEventListener("focusin", onOver, true);
      document.removeEventListener("focusout", onOut, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", hide);
      pill.remove();
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    document.querySelectorAll<HTMLTableElement>("table.ios-table").forEach(labelTable);
    const batch = frameBatch<HTMLTableElement>((tables) => tables.forEach(labelTable));
    const tableObserver = new MutationObserver((mutations) => batch.add(...changedTables(mutations, "table.ios-table")));
    tableObserver.observe(document.body, { childList: true, subtree: true });

    return () => {
      tableObserver.disconnect();
      batch.stop();
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <LanguageProvider>
        <ConfirmProvider>
          <FileViewerProvider>
           {cacheReady ? <Outlet /> : <div className="min-h-screen bg-background" />}
          </FileViewerProvider>
          <NativeAppLock />
          <LateParts />
          <ExportProgressHost />
          <Toaster richColors expand visibleToasts={2} position="top-center" offset={{ top: "calc(var(--safe-top) + 24px)" }} mobileOffset={{ top: "calc(var(--safe-top) + 12px)" }} />
          <HapticsHost />
        </ConfirmProvider>
      </LanguageProvider>
    </QueryClientProvider>
  );
}


