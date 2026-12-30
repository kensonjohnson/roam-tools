import { type Ctx, contribute, defineFacet, forbidden, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { admitOwner, Http } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { Dictation, maxSeconds } from "./contract.ts";
import { AutoStop, dictationPlugin } from "./plugin.ts";
import { recognizer } from "./recognizer.ts";
import { worklet } from "./worklet.ts";

type Caller = Ctx<PiRoamPrincipal>;
const asset = dictationPlugin.route("capture.js");
const script = new TextEncoder().encode(worklet);
export default defineFacet((host, facet) => {
	facet.contribute(Preferences, [AutoStop]);
	// Restrict script-src to this static worklet. No user content or credentials in this route.
	contribute(host, dictationPlugin.id("asset"), (self) =>
		self.contribute(Http, {
			scripts: [asset],
			routes: {
				[`GET ${asset}`]: {
					public: true,
					handler: async () => ({
						kind: "bytes",
						mime: "text/javascript",
						size: script.length,
						read: async (offset, length) => script.slice(offset, offset + length),
					}),
				},
			},
		}),
	);
	let busy = false;
	host.serve(
		Dictation,
		(_params, _principal, _grant, self) => {
			let active:
				| {
						id: string;
						signIn: string;
						page: string;
						helper: ReturnType<typeof recognizer>;
						seq: number;
						bytes: number;
						started: number;
				  }
				| undefined;
			self.open(
				async () => null,
				() => active?.helper.close(),
			);
			// Roam may share an object between a person's devices. Authorize the actual caller on every frame.
			function current(id: string, ctx: Caller) {
				const caller = ctx.principal;
				if (
					!active ||
					caller?.kind !== "person" ||
					caller.signIn !== active.signIn ||
					ctx.incarnation !== active.page ||
					active.id !== id
				)
					throw forbidden("No matching recording");
				return active;
			}
			async function send(id: string, seq: number, ctx: Caller, pcm?: Uint8Array) {
				const stream = current(id, ctx);
				const length = pcm?.length ?? 0;
				if (
					seq !== stream.seq ||
					length % 2 ||
					stream.bytes + length > (maxSeconds + 1) * 32000 ||
					Date.now() - stream.started > (maxSeconds + 40) * 1000
				) {
					stream.helper.close();
					throw forbidden("Invalid dictation frame");
				}
				stream.bytes += length;
				// Until acknowledged, no further frames (including finish) are allowed.
				stream.seq = -1;
				try {
					const reply = await stream.helper.request(ctx.abortSignal, pcm ?? new Uint8Array());
					stream.seq = seq + 1;
					return reply;
				} catch {
					throw forbidden("Dictation interrupted");
				} finally {
					if (!pcm) stream.helper.close();
				}
			}
			return {
				start: async ({ id, autoStop }, ctx) => {
					const caller = ctx.principal;
					if (caller?.kind !== "person" || !caller.signIn) throw forbidden("Sign in to dictate");
					if (busy) return "busy" as const;
					const helper = recognizer(() => {
						active = undefined;
						busy = false;
					}, autoStop);
					busy = true;
					active = {
						id,
						signIn: caller.signIn,
						page: ctx.incarnation,
						helper,
						seq: -1,
						bytes: 0,
						started: Date.now(),
					};
					try {
						await helper.request(ctx.abortSignal);
						if (!active || active.helper !== helper) return "setup" as const;
						active.seq = 0;
						return "ready" as const;
					} catch {
						return "setup" as const;
					}
				},
				push: ({ id, seq, pcm }, ctx) => send(id, seq, ctx, pcm),
				finish: async ({ id, seq }, ctx) => (await send(id, seq, ctx)).text,
				cancel: async ({ id }, ctx) => {
					current(id, ctx).helper.close();
					return null;
				},
			};
		},
		{
			admit: admitOwner,
			untraced: true,
			accepts: {
				1: {
					methods: {
						start: { args: ({ id }) => ({ id, autoStop: false }) },
						push: { result: ({ text }) => text },
					},
				},
			},
		},
	);
});
