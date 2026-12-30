import { bool, bytes, evolve, int, method, obj, oneOf, Server, str } from "@earendil-works/pi-roam/v1";
import { dictationPlugin } from "./plugin.ts";

export const maxFrame = 5120;
export const maxSeconds = 300;
const id = str({ min: 36, max: 36 });
const seq = int({ min: 0, max: 10000 });
const text = str({ max: 32768 });
export const DictationV1 = dictationPlugin.remote("stream", {
	version: 1,
	params: { composer: id },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		start: method(obj({ id }), oneOf("ready", "busy", "setup")),
		push: method(obj({ id, seq, pcm: bytes({ min: 2, max: maxFrame }) }), text),
		finish: method(obj({ id, seq }), text),
		cancel: method(obj({ id })),
	},
});

export const Dictation = evolve(DictationV1, (e) =>
	e.args("start", obj({ id, autoStop: bool() })).result("push", obj({ text, vad: bool(), endpoint: bool() })),
);
