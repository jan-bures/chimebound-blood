import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "chimebound-sync",
		compatibilityDate: "2026-12-09",
		entrypoint: "src/index.js",
		domains: [
			"chimebound.janbures.dev",
		],
		env: {
			SYNC_KV: bindings.kv({
				id: "5da1ed356d634b1fb9f34a9efe8520f4",
			}),
		},
	},
});
