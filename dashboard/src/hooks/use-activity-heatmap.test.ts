import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getUsageDaily, getUsageHeatmap } from "../lib/api";
import { useActivityHeatmap } from "./use-activity-heatmap";

vi.mock("../lib/api", () => ({
  getUsageDaily: vi.fn(),
  getUsageHeatmap: vi.fn(),
}));
vi.mock("../lib/mock-data", () => ({ isMockEnabled: () => false }));

describe("useActivityHeatmap request ordering", () => {
  beforeEach(() => {
    vi.mocked(getUsageHeatmap).mockReset();
    vi.mocked(getUsageDaily).mockReset();
    window.localStorage.clear();
  });

  it("ignores a late response from a previous device scope", async () => {
    let resolveOld: (value: any) => void = () => {};
    let resolveNew: (value: any) => void = () => {};
    vi.mocked(getUsageHeatmap).mockImplementation(({ device }: any) =>
      new Promise((resolve) => {
        if (device === "old-device") resolveOld = resolve;
        else resolveNew = resolve;
      }),
    );

    const { result, rerender } = renderHook(
      ({ deviceId }) =>
        useActivityHeatmap({
          baseUrl: "http://127.0.0.1:7680",
          cacheKey: "heatmap-race",
          weeks: 4,
          timeZone: "UTC",

          accessToken: "local-test-token",
          deviceId,
          now: new Date("2026-08-20T12:00:00Z"),
        }),
      { initialProps: { deviceId: "old-device" } },
    );

    await waitFor(() => expect(getUsageHeatmap).toHaveBeenCalledTimes(1));
    rerender({ deviceId: "new-device" });
    await waitFor(() => expect(getUsageHeatmap).toHaveBeenCalledTimes(2));

    await act(async () =>
      resolveNew({
        weeks: [[{ day: "2026-08-20", level: 2, total_tokens: 200 }]],
        active_days: 1,
        marker: "new",
      }),
    );
    await waitFor(() => expect(result.current.heatmap?.marker).toBe("new"));

    await act(async () =>
      resolveOld({
        weeks: [[{ day: "2026-08-20", level: 1, total_tokens: 100 }]],
        active_days: 1,
        marker: "old",
      }),
    );
    expect(result.current.heatmap?.marker).toBe("new");
    expect(result.current.loading).toBe(false);
  });

  it("only applies the newest of overlapping manual refreshes", async () => {
    const resolvers: Array<(value: any) => void> = [];
    vi.mocked(getUsageHeatmap).mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );

    const { result } = renderHook(() =>
      useActivityHeatmap({
        baseUrl: "http://127.0.0.1:7680",
        cacheKey: "heatmap-manual-race",
        weeks: 4,
        timeZone: "UTC",

        accessToken: "local-test-token",
        now: new Date("2026-08-20T12:00:00Z"),
      }),
    );
    await waitFor(() => expect(getUsageHeatmap).toHaveBeenCalledTimes(1));

    let firstRefresh: Promise<void> = Promise.resolve();
    let secondRefresh: Promise<void> = Promise.resolve();
    await act(async () => {
      firstRefresh = result.current.refresh();
    });
    await waitFor(() => expect(getUsageHeatmap).toHaveBeenCalledTimes(2));

    await act(async () => {
      secondRefresh = result.current.refresh();
    });
    await waitFor(() => expect(getUsageHeatmap).toHaveBeenCalledTimes(3));

    await act(async () =>
      resolvers[2]?.({
        weeks: [[{ day: "2026-08-20", level: 2, total_tokens: 200 }]],
        marker: "latest",
      }),
    );
    await waitFor(() => expect(result.current.heatmap?.marker).toBe("latest"));
    await act(async () =>
      resolvers[1]?.({
        weeks: [[{ day: "2026-08-20", level: 1, total_tokens: 100 }]],
        marker: "stale",
      }),
    );
    await firstRefresh;
    await secondRefresh;

    // Release the mount request as well so the test leaves no pending work.
    await act(async () =>
      resolvers[0]?.({
        weeks: [[{ day: "2026-08-20", level: 1, total_tokens: 100 }]],
        marker: "mount",
      }),
    );

    expect(result.current.heatmap?.marker).toBe("latest");
    expect(result.current.loading).toBe(false);
  });
});
