import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { ModelProviderRegistry } from "../../src/model-providers.ts";
import { buildRuntimeRegistry, loadProviderTypes } from "../../src/provider-catalog.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadStarterModelConfig() {
    const configPath = path.resolve(__dirname, "../../../../deploy/config/model_providers.local-docker.json");
    return JSON.parse(fs.readFileSync(configPath, "utf8"));
}

function readRepoFile(relativePath) {
    return fs.readFileSync(path.resolve(__dirname, "../../../..", relativePath), "utf8");
}

describe("starter docker model config", () => {
    it("keeps the local starter catalog on the current GHCP model family", () => {
        const config = loadStarterModelConfig();
        const provider = config.providers.find((entry) => entry.id === "github-copilot");
        expect(provider).toBeTruthy();

        const names = provider.models.map((model) => typeof model === "string" ? model : model.name);

        // The chat models GitHub Copilot offered on 2026-12-10 (models.list), "auto" excluded.
        expect(config.defaultModel).toBe("github-copilot:claude-sonnet-5.5");
        expect(names).toEqual([
            "claude-sonnet-5.5",
            "claude-sonnet-5",
            "claude-opus-5.5",
            "claude-haiku-5.5",
            "claude-haiku-4.5",
            "gpt-6.2-sol",
            "gpt-6.2-astra",
            "gpt-6.1-terra",
            "gpt-6.1-sol",
            "gpt-6-sol",
            "gpt-6-luna",
            "gpt-6-astra",
            "gpt-5.6-sol",
            "gpt-5.6-luna",
            "gpt-5.3-codex",
            "mai-code-2-flash",
            "mai-code-2",
            "mai-code-1.1-flash",
            "grok-4.7",
            "grok-4.6",
            "gpt-5.6-sol-fast",
            "gemini-4-neon",
            "gemini-4-hydrogen",
            "gemini-4-carbon",
            "gemini-4-argon",
        ]);
        // Retired from the catalog: Copilot no longer offers them.
        for (const retired of ["claude-opus-5", "claude-opus-4.8", "claude-opus-4.7", "claude-sonnet-4.6", "gpt-5.4",
            "gpt-5.4-mini", "gpt-5.6-terra", "gpt-5.5", "gpt-5-mini", "gpt-5.1"]) {
            expect(names).not.toContain(retired);
        }

        // Context-window tiers are declared on the models that support them,
        // and always default to the smaller ("default") window.
        for (const name of ["claude-opus-5.5", "claude-sonnet-5.5", "gpt-6.2-sol", "gpt-5.6-sol", "gpt-5.6-sol-fast", "gpt-5.6-luna"]) {
            const model = provider.models.find((m) => (typeof m === "string" ? m : m.name) === name);
            expect(model.supportedContextTiers).toEqual(["default", "long_context"]);
            expect(model.defaultContextTier).toBe("default");
        }

        // The 5.6 family takes the FULL effort range GitHub Copilot offers for
        // it — `none` and `max` included (live Copilot record, 2026-12-10).
        // Dropping either end silently removes a choice from the picker.
        for (const name of ["gpt-5.6-sol", "gpt-5.6-sol-fast", "gpt-5.6-luna"]) {
            const model = provider.models.find((m) => m.name === name);
            expect(model.supportedReasoningEfforts).toEqual(["none", "low", "medium", "high", "xhigh", "max"]);
            expect(model.defaultReasoningEffort).toBe("medium");
        }

        const opus = provider.models.find((model) => model.name === "claude-opus-5.5");
        expect(opus.supportedReasoningEfforts).toEqual(["low", "medium", "high", "xhigh", "max"]);
        expect(opus.contextWindowSizes).toEqual({ default: 200_000, long_context: 1_000_000 });

        const descriptor = new ModelProviderRegistry(config).getDescriptor("github-copilot:claude-opus-5.5");
        expect(descriptor.supportedReasoningEfforts).toEqual(["low", "medium", "high", "xhigh", "max"]);
    });
});

describe("GPT-6 Astra provider type catalog", () => {
    const catalogs = [
        ".model_providers.example.json",
        "deploy/config/model_providers.ghcp.json",
        "deploy/config/model_providers.local-docker.json",
        "deploy/providers/azure/gitops/worker/base/model_providers.json",
    ];
    const metadata = {
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
        defaultReasoningEffort: "medium",
        supportedContextTiers: ["default", "long_context"],
        defaultContextTier: "default",
        contextWindowSizes: { default: 272000, long_context: 1050000 },
    };

    it.each(catalogs)("exposes verified Copilot capabilities in %s", (file) => {
        const config = JSON.parse(readRepoFile(file));
        const github = config.providers.find((provider) => provider.id === "github-copilot");
        expect(github.type).toBe("github");
        const astra = github.models.filter((model) => model.name === "gpt-6-astra");
        expect(astra).toHaveLength(1);
        expect(astra[0]).toMatchObject({ name: "gpt-6-astra", ...metadata });
        const types = loadProviderTypes(config);
        expect(types.getDescriptor("github-copilot:gpt-6-astra")).toMatchObject({ modelName: "gpt-6-astra", ...metadata });
        for (const provider of config.providers.filter((entry) => entry.type !== "github")) {
            expect(provider.models.some((model) => (model.name ?? model) === "gpt-6-astra")).toBe(false);
        }
    });

    it("existing personal providers inherit Astra with their own credentials", () => {
        const types = loadProviderTypes(loadStarterModelConfig());
        const instances = ["alice", "bob"].map((name, index) => ({
            name: `${name}-copilot`, typeId: "github-copilot", class: "personal",
            ownerUserId: index + 1, baseUrl: null,
            secretRef: { kind: "githubToken", value: `${name}-test-token` },
        }));
        instances.push({ name: "expired-copilot", typeId: "github-copilot", class: "personal",
            ownerUserId: 3, baseUrl: null, secretRef: {} });
        const original = structuredClone(instances);
        const registry = buildRuntimeRegistry(types, instances);
        for (const name of ["alice", "bob"]) {
            const ref = `${name}-copilot:gpt-6-astra`;
            expect(registry.getDescriptor(ref)).toMatchObject({ modelName: "gpt-6-astra", ...metadata });
            expect(registry.resolve(ref).githubToken).toBe(`${name}-test-token`);
        }
        expect(registry.resolve("expired-copilot:gpt-6-astra")).toBeUndefined();
        expect(instances).toEqual(original);
    });
});
