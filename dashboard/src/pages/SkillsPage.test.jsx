import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { copy } from "../lib/copy";
import {
  addSkillRepo,
  deleteLocalSkill,
  discoverSkills,
  getInstalledSkills,
  getSkillRepos,
  importLocalSkill,
  installSkill,
  removeSkillRepo,
  restoreSkill,
  searchSkills,
  setSkillTargets,
  uninstallSkill,
  updateSkills,
} from "../lib/skills-api";
import { buildLocallyInstalledKeys, SkillsPage } from "./SkillsPage.jsx";

vi.mock("../lib/skills-api", () => ({
  updateSkills: vi.fn(),
  addSkillRepo: vi.fn(),
  deleteLocalSkill: vi.fn(),
  discoverSkills: vi.fn(),
  getInstalledSkills: vi.fn(),
  getSkillRepos: vi.fn(),
  importLocalSkill: vi.fn(),
  installSkill: vi.fn(),
  removeSkillRepo: vi.fn(),
  restoreSkill: vi.fn(),
  searchSkills: vi.fn(),
  setSkillTargets: vi.fn(),
  uninstallSkill: vi.fn(),
}));

beforeEach(() => {
  window.history.replaceState({}, "", "/skills");
  vi.mocked(getInstalledSkills).mockResolvedValue({
    targets: [
      { id: "claude", label: "Claude" },
      { id: "grok", label: "Grok" },
      { id: "antigravity", label: "Antigravity" },
    ],
    skills: [
      {
        id: "alpha-skill",
        name: "Alpha Skill",
        directory: "alpha-skill",
        description: "First installed skill.",
        targets: ["claude", "grok", "antigravity"],
        managed: true,
      },
      {
        id: "beta-skill",
        name: "Beta Skill",
        directory: "beta-skill",
        description: "Second installed skill.",
        targets: ["claude"],
        managed: true,
      },
    ],
  });
  vi.mocked(getSkillRepos).mockResolvedValue({ repos: [] });
  vi.mocked(discoverSkills).mockResolvedValue({ skills: [] });
  vi.mocked(searchSkills).mockResolvedValue({ skills: [] });
  vi.mocked(installSkill).mockResolvedValue({ ok: true });
  vi.mocked(uninstallSkill).mockResolvedValue({ ok: true });
  vi.mocked(restoreSkill).mockResolvedValue({ ok: true });
  vi.mocked(setSkillTargets).mockResolvedValue({ ok: true });
  vi.mocked(importLocalSkill).mockResolvedValue({ ok: true });
  vi.mocked(deleteLocalSkill).mockResolvedValue({ ok: true });
  vi.mocked(addSkillRepo).mockResolvedValue({ ok: true });
  vi.mocked(removeSkillRepo).mockResolvedValue({ ok: true });
  vi.mocked(updateSkills).mockResolvedValue({ results: [], updated: 0, skipped: 0, failed: 0, rateLimited: null });
});

describe("SkillsPage", () => {
  it("renders installed skills instead of the empty state", async () => {
    render(<SkillsPage />);

    expect(await screen.findByText("Alpha Skill")).toBeInTheDocument();
    expect(screen.getByText("Beta Skill")).toBeInTheDocument();
    expect(screen.getByText("First installed skill.")).toBeInTheDocument();
    expect(
      screen.getByRole("searchbox", { name: copy("skills.action.search_aria") }),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.queryByText(copy("skills.empty.my"))).not.toBeInTheDocument();
    });
  });

  it("filters the My tab list client-side by search query", async () => {
    const user = userEvent.setup();
    render(<SkillsPage />);

    expect(await screen.findByText("Alpha Skill")).toBeInTheDocument();
    expect(screen.getByText("Beta Skill")).toBeInTheDocument();

    const searchInput = screen.getByRole("searchbox", {
      name: copy("skills.action.search_aria"),
    });
    await user.type(searchInput, "alpha");

    await waitFor(() => {
      expect(screen.getByText("Alpha Skill")).toBeInTheDocument();
      expect(screen.queryByText("Beta Skill")).not.toBeInTheDocument();
    });
    expect(searchSkills).not.toHaveBeenCalled();
  });

  it("clears My tab search when clear search is clicked", async () => {
    const user = userEvent.setup();
    render(<SkillsPage />);

    expect(await screen.findByText("Alpha Skill")).toBeInTheDocument();

    const searchInput = screen.getByRole("searchbox", {
      name: copy("skills.action.search_aria"),
    });
    await user.type(searchInput, "alpha");

    await waitFor(() => {
      expect(screen.queryByText("Beta Skill")).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: copy("skills.action.search_clear") }));

    await waitFor(() => {
      expect(screen.getByText("Beta Skill")).toBeInTheDocument();
      expect(searchInput).toHaveValue("");
    });
  });

  it("shows inventory-only skills as read-only and excludes them from destructive actions", async () => {
    const user = userEvent.setup();
    vi.mocked(getInstalledSkills).mockResolvedValue({
      targets: [
        { id: "codex", label: "Codex", manageable: true },
        { id: "zcode", label: "ZCode", manageable: false },
      ],
      skills: [{
        id: "inventory:zcode:plugin:guide:diagnostics",
        key: "inventory:zcode:plugin:guide:diagnostics",
        name: "ZCode Diagnostics",
        directory: "diagnostics",
        targets: ["zcode"],
        targetStates: { zcode: "synced" },
        managed: false,
        readOnly: true,
        inventoryOnly: true,
        scope: "plugin",
        sourceName: "zcode-official/guide",
      }],
    });

    render(<SkillsPage />);

    expect(await screen.findByText("ZCode Diagnostics")).toBeInTheDocument();
    expect(screen.getByText(copy("skills.inventory.plugin"))).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", {
      name: copy("skills.select.row_aria", { name: "ZCode Diagnostics" }),
    })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", {
      name: copy("skills.row.open_details", { name: "ZCode Diagnostics" }),
    }));
    expect(await screen.findByText(copy("skills.inventory.read_only_managed"))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: copy("skills.detail.remove_button") })).not.toBeInTheDocument();
  });

  it("keeps unmanaged skill selection isolated by directory", async () => {
    const user = userEvent.setup();
    vi.mocked(getInstalledSkills).mockResolvedValue({
      targets: [{ id: "claude", label: "Claude" }],
      skills: [
        { name: "Local Alpha", directory: "local-alpha", targets: ["claude"], managed: false },
        { name: "Local Beta", directory: "local-beta", targets: ["claude"], managed: false },
      ],
    });

    render(<SkillsPage />);

    const alpha = await screen.findByRole("checkbox", {
      name: copy("skills.select.row_aria", { name: "Local Alpha" }),
    });
    const beta = screen.getByRole("checkbox", {
      name: copy("skills.select.row_aria", { name: "Local Beta" }),
    });
    await user.click(alpha);

    expect(alpha).toBeChecked();
    expect(beta).not.toBeChecked();
    expect(screen.getByText(copy("skills.select.count", { count: 1 }))).toBeInTheDocument();
  });





});

// updateSkills reports a rate limit as a return field, not a throw. handleUpdateAll
// branches on it; the per-row button used to fall through and toast success while
// the badge stayed up.
