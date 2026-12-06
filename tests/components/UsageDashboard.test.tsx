import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import {
  UsageDashboard,
  resetUsageSyncClockForTests,
} from "@/components/usage/UsageDashboard";
import { DEFAULT_VISIBLE_APPS } from "@/config/appConfig";
import { APP_IDS } from "@/config/appSpecs";
import { KNOWN_APP_TYPES } from "@/types/usage";
import { server } from "../msw/server";

const TAURI_ENDPOINT = "http://tauri.local";

/** 按应用返回模式（attached 随 mode 推导）；未覆盖的应用 direct。 */
function mockAppModes(modes: Record<string, string>, pending: string[] = []) {
  server.use(
    http.post(`${TAURI_ENDPOINT}/get_app_mode`, async ({ request }) => {
      const { appType } = (await request.json()) as { appType: string };
      if (pending.includes(appType)) return new Promise<never>(() => {});
      const mode = modes[appType] ?? "direct";
      return HttpResponse.json({
        mode,
        attached: mode !== "direct",
        routeProviderId: null,
        directProviderId: null,
      });
    }),
  );
}

function mockSettings(settings: Record<string, unknown>) {
  server.use(
    http.post(`${TAURI_ENDPOINT}/get_settings`, () =>
      HttpResponse.json(settings),
    ),
  );
}
import type { UsageRangeSelection } from "@/types/usage";
import { createTestQueryClient } from "../utils/testQueryClient";

const useProviderStatsMock = vi.hoisted(() => vi.fn());
const useModelStatsMock = vi.hoisted(() => vi.fn());
const useSummaryByAppMock = vi.hoisted(() => vi.fn());
const usageHeroMock = vi.hoisted(() => vi.fn());
const requestLogTableMock = vi.hoisted(() => vi.fn());
const detailPanelMock = vi.hoisted(() => vi.fn());
const usageApiMock = vi.hoisted(() => ({
  getUsageSummary: vi.fn(),
  syncSessionUsage: vi.fn(),
  getSessionUsageLastSync: vi.fn(),
  rebuildCodexUsage: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: unknown) => {
      if (typeof options === "string") return options;
      if (options && typeof options === "object") {
        const values = Object.entries(options as Record<string, unknown>)
          .filter(([name]) => name !== "defaultValue")
          .map(([, value]) => String(value));
        return values.length ? `${key}:${values.join(",")}` : key;
      }
      return key;
    },
    i18n: {
      resolvedLanguage: "en",
      language: "en",
    },
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

vi.mock("@/hooks/useUsageEventBridge", () => ({
  useUsageEventBridge: () => {},
}));

vi.mock("@/lib/api/usage", () => ({ usageApi: usageApiMock }));

vi.mock("@/lib/query/usage", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/query/usage")>(
      "@/lib/query/usage",
    );
  return {
    ...actual,
    useProviderStats: (...args: unknown[]) => useProviderStatsMock(...args),
    useModelStats: (...args: unknown[]) => useModelStatsMock(...args),
    useUsageSummaryByApp: (...args: unknown[]) => useSummaryByAppMock(...args),
  };
});

vi.mock("@/components/usage/UsageHero", () => ({
  UsageHero: (props: unknown) => {
    usageHeroMock(props);
    return <div data-testid="usage-hero" />;
  },
}));

vi.mock("@/components/usage/UsageTrendChart", () => ({
  UsageTrendChart: () => <div data-testid="usage-trend" />,
}));

vi.mock("@/components/usage/UsageHeatmap", () => ({
  UsageHeatmap: () => <div data-testid="usage-heatmap" />,
}));

vi.mock("@/components/usage/RequestLogTable", () => ({
  RequestLogTable: (props: { onOpenDetail?: (id: string) => void }) => {
    requestLogTableMock(props);
    return (
      <button type="button" onClick={() => props.onOpenDetail?.("req-1")}>
        open-row
      </button>
    );
  },
}));

vi.mock("@/components/usage/RequestDetailPanel", () => ({
  RequestDetailPanel: (props: { requestId: string | null }) => {
    detailPanelMock(props);
    return props.requestId ? (
      <div data-testid="request-detail">{props.requestId}</div>
    ) : null;
  },
}));

vi.mock("@/components/usage/ProviderStatsTable", () => ({
  ProviderStatsTable: () => <div data-testid="provider-stats-table" />,
}));

vi.mock("@/components/usage/ModelStatsTable", () => ({
  ModelStatsTable: () => <div data-testid="model-stats-table" />,
}));

vi.mock("@/components/usage/PricingConfigPanel", () => ({
  PricingConfigPanel: () => <div data-testid="pricing-config-panel" />,
}));

vi.mock("@/components/usage/UsageDateRangePicker", () => ({
  UsageDateRangePicker: ({
    triggerLabel,
    onApply,
  }: {
    triggerLabel: string;
    onApply: (selection: UsageRangeSelection) => void;
  }) => (
    <>
      <button type="button">{triggerLabel}</button>
      <button type="button" onClick={() => onApply({ preset: "all" })}>
        pick-all
      </button>
      <button
        type="button"
        onClick={() =>
          onApply({
            preset: "custom",
            customStartDate: 1_700_000_000,
            customEndDate: 1_700_086_400,
          })
        }
      >
        pick-custom
      </button>
    </>
  ),
}));

vi.mock("@/lib/query/proxy", () => ({
  useGlobalProxyConfig: () => ({
    data: { enableLogging: true },
    isLoading: false,
  }),
}));

const renderDashboard = (props: ComponentProps<typeof UsageDashboard> = {}) => {
  const queryClient = createTestQueryClient();
  return {
    ...render(
      <QueryClientProvider client={queryClient}>
        <UsageDashboard {...props} />
      </QueryClientProvider>,
    ),
    queryClient,
  };
};

const openSettings = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(
    screen.getByRole("button", { name: "usage.settings.title" }),
  );
};

const pickInterval = async (
  user: ReturnType<typeof userEvent.setup>,
  label: string,
) => {
  // jsdom 没有 scrollIntoView，下拉打开时会调
  Element.prototype.scrollIntoView = vi.fn();
  await user.click(
    await screen.findByRole("combobox", { name: "usage.refreshInterval" }),
  );
  await user.click(await screen.findByRole("option", { name: label }));
};

// 页头同步按钮：文字是上次同步的时间（没同步过时是「立即同步」）
const syncButton = () =>
  screen.getByRole("button", { name: /^usage\.(syncStatus|sessionSync)\./ });

describe("UsageDashboard", () => {
  beforeEach(() => {
    resetUsageSyncClockForTests();
    // 应用 chips 默认全可见（全 route）；新过滤用例按需覆盖
    mockAppModes(
      Object.fromEntries(KNOWN_APP_TYPES.map((app) => [app, "route"])),
    );
    useProviderStatsMock.mockReset();
    useModelStatsMock.mockReset();
    useSummaryByAppMock.mockReset();
    usageHeroMock.mockReset();
    requestLogTableMock.mockReset();
    detailPanelMock.mockReset();
    useProviderStatsMock.mockReturnValue({
      data: [
        {
          providerId: "p1",
          appType: "claude",
          providerName: "DeepSeek",
          requestCount: 12,
          totalTokens: 100,
          totalCost: "1",
          successRate: 100,
          avgLatencyMs: 0,
        },
      ],
    });
    useModelStatsMock.mockReturnValue({ data: [] });
    useSummaryByAppMock.mockReturnValue({ data: [] });
    usageApiMock.getUsageSummary.mockResolvedValue({ totalRequests: 5 });
    usageApiMock.getSessionUsageLastSync.mockReset().mockResolvedValue(null);
    usageApiMock.syncSessionUsage.mockResolvedValue({
      imported: 2,
      skipped: 0,
      filesScanned: 3,
      suspectedDuplicates: 0,
      deferredFiles: 0,
      errors: [],
    });
  });

  it("swaps the trend chart for the heatmap on the all-time range", async () => {
    const user = userEvent.setup();
    renderDashboard();

    expect(await screen.findByTestId("usage-trend")).toBeInTheDocument();
    expect(screen.queryByTestId("usage-heatmap")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "pick-all" }));

    expect(await screen.findByTestId("usage-heatmap")).toBeInTheDocument();
    expect(screen.queryByTestId("usage-trend")).not.toBeInTheDocument();
    expect(usageHeroMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ range: { preset: "all" } }),
    );
  });

  it("reopens on the last tab and preset range, but not on a custom range", async () => {
    const user = userEvent.setup();
    const first = renderDashboard();

    await user.click(screen.getByRole("button", { name: "pick-all" }));
    await user.click(screen.getByRole("tab", { name: /^usage\.tabs\.models/ }));
    first.unmount();

    const second = renderDashboard();
    expect(await screen.findByTestId("usage-heatmap")).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /^usage\.tabs\.models/ }),
    ).toHaveAttribute("aria-selected", "true");

    // 自定义范围不记：下次还是上一个预设
    await user.click(screen.getByRole("button", { name: "pick-custom" }));
    expect(usageHeroMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        range: expect.objectContaining({ preset: "custom" }),
      }),
    );
    second.unmount();

    renderDashboard();
    expect(usageHeroMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ range: { preset: "all" } }),
    );
  });

  it("ignores a remembered tab or range it does not recognise", () => {
    // 「设置」页签已经并进用量设置抽屉
    localStorage.setItem("cc-switch.usage.tab", "settings");
    localStorage.setItem("cc-switch.usage.rangePreset", "custom");
    renderDashboard();

    expect(
      screen.getByRole("tab", { name: /^usage\.requestLogs/ }),
    ).toHaveAttribute("aria-selected", "true");
    expect(usageHeroMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ range: { preset: "today" } }),
    );
  });

  it("shows the saved refresh interval in the settings drawer", async () => {
    const user = userEvent.setup();
    renderDashboard({ refreshIntervalMs: 5000 });

    await openSettings(user);
    expect(
      await screen.findByRole("combobox", { name: "usage.refreshInterval" }),
    ).toHaveTextContent("usage.refreshMenu.label:5");
  });

  it("treats a legacy 'off' interval as the 60 second default", async () => {
    const user = userEvent.setup();
    renderDashboard({ refreshIntervalMs: 0 });

    await openSettings(user);
    expect(
      await screen.findByRole("combobox", { name: "usage.refreshInterval" }),
    ).toHaveTextContent("usage.refreshMenu.label:60");
  });

  it("defaults to today", () => {
    renderDashboard();

    expect(usageHeroMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ metric: "tokens" }),
    );
    expect(
      screen.getByRole("button", { name: "usage.presetToday" }),
    ).toBeInTheDocument();
    expect(usageHeroMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ range: { preset: "today" } }),
    );
  });

  it("filters usage queries to an app from its icon chip", async () => {
    const user = userEvent.setup();
    renderDashboard();

    // chips 需等模式查询回来才渲染（Pi 等非代理应用没有 chip，用 Codex）
    await user.click(await screen.findByRole("button", { name: "Codex" }));

    await waitFor(() =>
      expect(useProviderStatsMock).toHaveBeenLastCalledWith(
        expect.anything(),
        { appType: "codex" },
        expect.anything(),
      ),
    );
    expect(useModelStatsMock).toHaveBeenLastCalledWith(
      expect.anything(),
      { appType: "codex", providerName: undefined },
      expect.anything(),
    );
    expect(usageHeroMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ appType: "codex" }),
    );
    // 芯片只有图标，名字由 aria-label 提供
    expect(
      screen.getByRole("button", { name: "Codex", pressed: true }),
    ).toBeInTheDocument();
  });

  it("filters to Oh My Pi separately from Pi", async () => {
    const user = userEvent.setup();
    // fork 语义：chips 由 useStatsAppTypes 决定；omp 是会话用量导入应用，
    // 不查路由模式、仅按侧栏可见即列出。
    renderDashboard();

    // Two products, two filters: the chip must query appType "omp" and must
    // not be confused with Pi's.
    await user.click(await screen.findByRole("button", { name: "Oh My Pi" }));

    await waitFor(() =>
      expect(useProviderStatsMock).toHaveBeenLastCalledWith(
        expect.anything(),
        { appType: "omp" },
        expect.anything(),
      ),
    );
    expect(usageHeroMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ appType: "omp" }),
    );
    // fork 语义：Pi 非代理应用不进 chips；omp 靠会话用量导入显示，不与 Pi 混淆
    expect(
      screen.queryByRole("button", { name: "Pi" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Oh My Pi", pressed: true }),
    ).toBeInTheDocument();
  });

  it("starts with the app filter passed in from an app page", async () => {
    renderDashboard({ initialAppType: "codex" });

    // 模式查询解析前不重置合法选中（pending ≠ direct），解析后 codex chip 按下
    expect(
      await screen.findByRole("button", { name: /Codex/, pressed: true }),
    ).toBeInTheDocument();
    expect(usageHeroMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ appType: "codex" }),
    );
  });

  // 上游 711a4127 / #10006 基于 filterApps（只按 visibleApps 过滤、隐藏仍保留选中、
  // Claude Desktop 折叠进 Claude Code）的 8 个筛选用例不适用于 fork：fork 的 chips 走
  // useStatsAppTypes（侧栏可见 + 路由/聚合模式 + 会话用量导入应用），选中应用越界时
  // 由 pendingApps 守卫重置为 all。#10006 的「顺序跟随应用页拖拽」已吸收进
  // useStatsAppTypes，覆盖见下方 describe("UsageDashboard app chips filter")。

  const scopeTrigger = () =>
    screen.getByRole("button", {
      name: /^(usage\.providerFilter\.label|DeepSeek) \/ /,
    });

  it("filters by provider and lists request counts", async () => {
    const user = userEvent.setup();
    renderDashboard();

    await user.click(scopeTrigger());
    const item = await screen.findByRole("menuitem", { name: /DeepSeek/ });
    expect(item).toHaveTextContent("12");
    await user.click(item);

    await waitFor(() =>
      expect(usageHeroMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ providerName: "DeepSeek", model: undefined }),
      ),
    );
    expect(scopeTrigger()).toHaveTextContent(
      "DeepSeek / usage.modelFilter.label",
    );
  });

  it("picks a model from the provider's submenu", async () => {
    const user = userEvent.setup();
    useModelStatsMock.mockImplementation(
      (_range: unknown, filters: { providerName?: string }) => ({
        data:
          filters.providerName === "DeepSeek"
            ? [{ model: "deepseek-chat", requestCount: 7 }]
            : [],
      }),
    );
    renderDashboard();

    await user.click(scopeTrigger());
    const provider = await screen.findByRole("menuitem", { name: /DeepSeek/ });
    provider.focus();
    await user.keyboard("{ArrowRight}");
    await user.click(
      await screen.findByRole("menuitem", { name: /deepseek-chat/ }),
    );

    await waitFor(() =>
      expect(usageHeroMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          providerName: "DeepSeek",
          model: "deepseek-chat",
        }),
      ),
    );
    expect(scopeTrigger()).toHaveTextContent("DeepSeek / deepseek-chat");
  });

  it("persists refresh interval changes", async () => {
    const user = userEvent.setup();
    const onRefreshIntervalChange = vi.fn().mockResolvedValue(true);
    renderDashboard({ onRefreshIntervalChange });

    await openSettings(user);
    await pickInterval(user, "usage.refreshMenu.label:5");

    await waitFor(() =>
      expect(onRefreshIntervalChange).toHaveBeenCalledWith(5000),
    );
    expect(
      screen.getByRole("combobox", { name: "usage.refreshInterval" }),
    ).toHaveTextContent("usage.refreshMenu.label:5");
  });

  it("rolls back optimistic interval changes when persistence fails", async () => {
    const user = userEvent.setup();
    const onRefreshIntervalChange = vi.fn().mockResolvedValue(false);
    renderDashboard({ onRefreshIntervalChange });

    await openSettings(user);
    await pickInterval(user, "usage.refreshMenu.label:5");

    await waitFor(() =>
      expect(onRefreshIntervalChange).toHaveBeenCalledWith(5000),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "usage.refreshInterval" }),
      ).toHaveTextContent("usage.refreshMenu.label:60"),
    );
  });

  it("syncs session logs from the header and shows when it last synced", async () => {
    const user = userEvent.setup();
    renderDashboard();

    // 还没同步过时按钮写「立即同步」
    expect(syncButton()).toHaveTextContent("usage.sessionSync.syncNow");
    // 打开页面会先自动扫一次，等它结束后再手动同步
    await waitFor(() =>
      expect(usageApiMock.syncSessionUsage).toHaveBeenCalledTimes(1),
    );
    await user.click(syncButton());

    await waitFor(() =>
      expect(usageApiMock.syncSessionUsage).toHaveBeenCalledTimes(2),
    );
    await waitFor(() =>
      expect(syncButton()).toHaveTextContent("usage.syncStatus.justNow"),
    );
  });

  it("shows when the background scan last finished", async () => {
    usageApiMock.getSessionUsageLastSync.mockResolvedValue(
      Date.now() - 5 * 60_000 - 1_000,
    );
    renderDashboard();

    await waitFor(() =>
      expect(syncButton()).toHaveTextContent("usage.syncStatus.minutesAgo:5"),
    );
  });

  it("prefers a manual sync that is newer than the last background scan", async () => {
    const user = userEvent.setup();
    usageApiMock.getSessionUsageLastSync.mockResolvedValue(
      Date.now() - 30 * 60_000,
    );
    renderDashboard();
    await waitFor(() =>
      expect(syncButton()).toHaveTextContent("usage.syncStatus.minutesAgo:30"),
    );

    await user.click(syncButton());

    await waitFor(() =>
      expect(syncButton()).toHaveTextContent("usage.syncStatus.justNow"),
    );
  });

  it("does not scan until settings load, and never once they say scanning is off", async () => {
    const client = createTestQueryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <UsageDashboard settingsReady={false} />
      </QueryClientProvider>,
    );
    await act(async () => {});
    expect(usageApiMock.syncSessionUsage).not.toHaveBeenCalled();
    view.rerender(
      <QueryClientProvider client={client}>
        <UsageDashboard settingsReady sessionAutoSyncEnabled={false} />
      </QueryClientProvider>,
    );
    await act(async () => {});
    expect(usageApiMock.syncSessionUsage).not.toHaveBeenCalled();
  });

  it("keeps the sync button about sync time when scanning is off, and hides the scan interval", async () => {
    const user = userEvent.setup();
    renderDashboard({ sessionAutoSyncEnabled: false });

    // 自动扫描开没开不写在同步按钮上
    expect(syncButton()).toHaveTextContent("usage.sessionSync.syncNow");
    expect(syncButton()).not.toHaveTextContent(/usage\.syncStatus\.off/);
    await openSettings(user);
    await screen.findByRole("switch", { name: "usage.sources.scanTitle" });
    expect(
      screen.queryByRole("combobox", { name: "usage.refreshInterval" }),
    ).not.toBeInTheDocument();
    expect(usageApiMock.syncSessionUsage).not.toHaveBeenCalled();
  });

  it("opens the request detail drawer from a log row", async () => {
    const user = userEvent.setup();
    renderDashboard();

    await user.click(screen.getByRole("button", { name: "open-row" }));

    expect(await screen.findByTestId("request-detail")).toHaveTextContent(
      "req-1",
    );
  });

  it("switches tabs and filters logs by status code", async () => {
    const user = userEvent.setup();
    renderDashboard({ onUsageDisplayChange: vi.fn() });

    await user.click(
      screen.getByRole("button", {
        name: "usage.statusCode: usage.statusFilter.all",
      }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "429" }));
    await waitFor(() =>
      expect(requestLogTableMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ statusCode: 429 }),
      ),
    );

    // 状态筛选和「显示的列」只在请求日志页签的工具栏里
    expect(
      screen.getByRole("button", { name: "usage.display.logColumns" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("tab", { name: /^usage\.tabs\.providers/ }),
    );
    expect(screen.getByTestId("provider-stats-table")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^usage\.statusCode/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: "usage.tabs.settings" }),
    ).not.toBeInTheDocument();
  });

  it("draws the request log with the columns picked in settings", () => {
    renderDashboard({
      usageDisplay: { currency: "CNY", requestLogColumns: { app: false } },
    });

    // 改过的列按设置走，没改过的按默认（新列默认不显示），时间列总在
    const columns = requestLogTableMock.mock.lastCall?.[0].columns;
    expect(columns).toContain("time");
    expect(columns).not.toContain("app");
    expect(columns).not.toContain("statusCode");
  });

  it("puts display settings above the pricing entry in the settings drawer", async () => {
    const user = userEvent.setup();
    renderDashboard({
      usageDisplay: { currency: "CNY" },
      onUsageDisplayChange: vi.fn(),
    });

    await openSettings(user);
    const display = await screen.findByRole("heading", {
      name: "usage.display.title",
    });
    const pricing = screen.getByRole("heading", { name: "usage.tabs.pricing" });
    expect(
      display.compareDocumentPosition(pricing) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByRole("textbox")).toHaveValue("6.8");

    // 定价表是单独的二级页，打开时抽屉先关
    expect(
      screen.queryByTestId("pricing-config-panel"),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "usage.settings.managePricing" }),
    );
    expect(
      await screen.findByTestId("pricing-config-panel"),
    ).toBeInTheDocument();
    // 不是模态框：新增 / 编辑定价的二级页叠在上面也要能点（模态框会把 body 设成不接指针事件）
    await waitFor(() =>
      expect(document.body.style.pointerEvents).not.toBe("none"),
    );
  });

  it("wires the tabs to the tabpanel and supports arrow / Home / End keys", async () => {
    const user = userEvent.setup();
    renderDashboard();

    const logsTab = screen.getByRole("tab", { name: /^usage\.requestLogs/ });
    expect(logsTab).toHaveAttribute("id", "usage-tab-logs");
    expect(logsTab).toHaveAttribute("aria-controls", "usage-tabpanel");
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      "usage-tab-logs",
    );

    logsTab.focus();
    await user.keyboard("{ArrowRight}");
    const providersTab = screen.getByRole("tab", {
      name: /^usage\.tabs\.providers/,
    });
    expect(providersTab).toHaveAttribute("aria-selected", "true");
    expect(providersTab).toHaveFocus();
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      "usage-tab-providers",
    );

    await user.keyboard("{End}");
    expect(
      screen.getByRole("tab", { name: /^usage\.tabs\.models/ }),
    ).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(logsTab).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowLeft}");
    expect(
      screen.getByRole("tab", { name: /^usage\.tabs\.models/ }),
    ).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Home}");
    expect(logsTab).toHaveFocus();
  });

  it("toggles session scanning and links to routing settings from the settings drawer", async () => {
    const user = userEvent.setup();
    const onSessionAutoSyncEnabledChange = vi.fn();
    const onOpenRoutingSettings = vi.fn();
    renderDashboard({ onSessionAutoSyncEnabledChange, onOpenRoutingSettings });

    await openSettings(user);
    await user.click(
      await screen.findByRole("switch", { name: "usage.sources.scanTitle" }),
    );
    expect(onSessionAutoSyncEnabledChange).toHaveBeenCalledWith(false);

    await user.click(
      screen.getByRole("button", { name: /usage.sources.editLogging/ }),
    );
    expect(onOpenRoutingSettings).toHaveBeenCalledTimes(1);
  });

  it("shows the empty state when there is no usage at all", async () => {
    usageApiMock.getUsageSummary.mockResolvedValue({ totalRequests: 0 });
    renderDashboard();

    expect(await screen.findByText("usage.empty.title")).toBeInTheDocument();
    expect(screen.queryByTestId("usage-hero")).not.toBeInTheDocument();
  });

  it("still lets pricing be opened from the empty state", async () => {
    usageApiMock.getUsageSummary.mockResolvedValue({ totalRequests: 0 });
    const user = userEvent.setup();
    renderDashboard();

    await screen.findByText("usage.empty.title");
    expect(
      screen.queryByTestId("pricing-config-panel"),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "usage.empty.configurePricing" }),
    );
    expect(
      await screen.findByTestId("pricing-config-panel"),
    ).toBeInTheDocument();
    // 空库里没有可看的概览，不画全是 0 的卡
    expect(screen.queryByTestId("usage-hero")).not.toBeInTheDocument();
  });
});

describe("UsageDashboard app chips filter (sidebar + mode)", () => {
  beforeEach(() => {
    resetUsageSyncClockForTests();
    mockAppModes(
      Object.fromEntries(KNOWN_APP_TYPES.map((app) => [app, "route"])),
    );
  });

  it("app chips hidden for apps not in sidebar or in direct mode", async () => {
    // claude=route、gemini=stack，其余 direct（mockAppModes 兜底）
    mockAppModes({ claude: "route", gemini: "stack" });
    renderDashboard();

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Claude Code" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Gemini CLI" }),
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: "Codex" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Pi" }),
    ).not.toBeInTheDocument();
    // 「全部」恒显
    expect(
      screen.getByRole("button", { name: "usage.appFilter.all" }),
    ).toBeInTheDocument();
  });

  it("sidebar-off app chip hidden even when routed", async () => {
    mockAppModes({ claude: "route", gemini: "route" });
    mockSettings({
      visibleApps: { ...DEFAULT_VISIBLE_APPS },
      sidebarApps: { ...DEFAULT_VISIBLE_APPS, gemini: false },
    });
    renderDashboard();

    // claude chip 出现说明模式查询已解析；gemini 虽在路由也被侧栏开关过滤
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Claude Code" }),
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: "Gemini CLI" }),
    ).not.toBeInTheDocument();
  });

  it("orders chips by the app order dragged on the Apps page", async () => {
    // 吸收上游 #10006：过滤仍是 fork 的「侧栏 + 路由模式」，顺序跟随「应用」页的 appOrder。
    // 真实拖拽保存的是完整顺序；把 Gemini / Codex / Claude 拖到最前，其余保持默认序。
    const moved = new Set(["gemini", "codex", "claude"]);
    mockAppModes({ claude: "route", codex: "route", gemini: "stack" });
    mockSettings({
      visibleApps: { ...DEFAULT_VISIBLE_APPS },
      appOrder: [
        "gemini",
        "codex",
        "claude",
        ...APP_IDS.filter((app) => !moved.has(app)),
      ],
    });
    renderDashboard();

    await waitFor(() => {
      const group = screen.getByRole("group", {
        name: "usage.appFilter.label",
      });
      const names = within(group)
        .getAllByRole("button")
        .slice(1)
        .map((button) => button.getAttribute("aria-label"));
      // 走路由 / 聚合模式的三个应用按 appOrder 排在最前；其后是总会列出的
      // 五个「不走代理但有会话用量」的应用（dsh / omp / codebuddy / zcode / qoder）
      expect(names.slice(0, 3)).toEqual(["Gemini CLI", "Codex", "Claude Code"]);
      expect(names).toHaveLength(8);
      expect(names).toContain("Qoder CLI");
    });
  });

  it("selected appType resets to all when filtered out", async () => {
    const modes = new Map<string, string>([["claude", "route"]]);
    server.use(
      http.post(`${TAURI_ENDPOINT}/get_app_mode`, async ({ request }) => {
        const { appType } = (await request.json()) as { appType: string };
        const mode = modes.get(appType) ?? "direct";
        return HttpResponse.json({
          mode,
          attached: mode !== "direct",
          routeProviderId: null,
          directProviderId: null,
        });
      }),
    );
    const view = renderDashboard({ initialAppType: "claude" });
    expect(
      await screen.findByRole("button", { name: "Claude Code" }),
    ).toHaveAttribute("aria-pressed", "true");

    // claude 切回直连后重挂载（新 QueryClient 重新查询）：选中项被过滤，自动回「全部」
    modes.set("claude", "direct");
    view.unmount();
    renderDashboard({ initialAppType: "claude" });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "usage.appFilter.all" }),
      ).toHaveAttribute("aria-pressed", "true");
    });
    expect(
      screen.queryByRole("button", { name: "Claude Code" }),
    ).not.toBeInTheDocument();
  });

  it("mode query pending keeps chip hidden without breaking render", async () => {
    const user = userEvent.setup();
    mockAppModes({}, ["gemini"]);
    renderDashboard();

    expect(
      screen.getByRole("button", { name: "usage.appFilter.all" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Gemini CLI" }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "usage.appFilter.all" }),
    );
    expect(
      screen.getByRole("button", { name: "usage.appFilter.all" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("non-proxy apps never query mode and their hidden selection resets to all", async () => {
    // 真实后端 get_app_mode 对不支持本地代理的应用直接报错；
    // 这些应用不该被查询（IPC 噪音），也不该因报错卡在 pending 里留下幽灵筛选
    const calls: string[] = [];
    server.use(
      http.post(`${TAURI_ENDPOINT}/get_app_mode`, async ({ request }) => {
        const { appType } = (await request.json()) as { appType: string };
        calls.push(appType);
        if (appType === "claude" || appType === "codex") {
          return HttpResponse.json({
            mode: "route",
            attached: true,
            routeProviderId: null,
            directProviderId: null,
          });
        }
        return new HttpResponse("not supported", { status: 500 });
      }),
    );
    // 应用页「查看此应用的用量」会带着 opencode 进统计页
    renderDashboard({ initialAppType: "opencode" });

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "usage.appFilter.all" }),
      ).toHaveAttribute("aria-pressed", "true");
    });
    expect(calls).not.toContain("opencode");
    expect(calls).not.toContain("pi");
    expect(calls).not.toContain("mcode");
  });
});
