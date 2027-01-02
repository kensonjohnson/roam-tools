import { defineFacet, invalid, until } from "@earendil-works/pi-roam/v1";
import { admitBySessionAccess } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { SessionWork } from "./contract.ts";

export default defineFacet((host) => {
	host.serve(
		SessionWork,
		(_params, _principal, _admitted, self) => {
			const opened = self.registry(SessionHarness);
			return {
				hasWork: async (_args, ctx) => {
					const harness = await until(opened, (h) => h !== undefined, ctx);
					const unavailable = () => invalid("args", "Session work is unavailable.");
					if (!harness || harness.closing) throw unavailable();
					// The session-wide inspection includes subagents and queued inputs that survive Stop.
					const { scheduling, tasks, submissions } = await harness.durable.inspect(ctx);
					if (harness.closing || opened.value !== harness || scheduling === "closing") throw unavailable();
					return tasks.length > 0 || submissions.length > 0;
				},
			};
		},
		{ admit: admitBySessionAccess(SessionWork) },
	);
});
