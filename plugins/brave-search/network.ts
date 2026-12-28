import dns from "node:dns";
import { get as httpGet, type IncomingMessage } from "node:http";
import { get as httpsGet } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { type Failure, URL_LIMIT } from "./contract.ts";

export const BYTE_LIMIT = 2 * 1024 * 1024;
const unzip = promisify(gunzip);

// Only these codes and numeric statuses may leave the transport. In particular, never forward
// a request error (which could include headers), status text, or an upstream error body.
export class RequestError extends Error {
	readonly failure: Failure;
	constructor(code: Failure["code"], status?: number) {
		super(code);
		this.failure = { kind: "error", code, ...(status === undefined ? {} : { status }) };
	}
}
export function failure(error: unknown, signal: AbortSignal): Failure {
	if (signal.aborted) return { kind: "error", code: signal.reason?.name === "TimeoutError" ? "timeout" : "cancelled" };
	return error instanceof RequestError ? error.failure : { kind: "error", code: "network" };
}

// IANA special-purpose registries, conservatively excluding even the anycast exceptions.
// IPv6 must also be global unicast: no IPv4-mapped addresses, NAT64 or site-local space.
const reserved = new BlockList();
for (const [addr, bits] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.31.196.0", 24],
	["192.52.193.0", 24],
	["192.88.99.0", 24],
	["192.168.0.0", 16],
	["192.175.48.0", 24],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 3],
] as const)
	reserved.addSubnet(addr, bits);
reserved.addAddress("168.63.129.16"); // Azure platform virtual IP.
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [addr, bits] of [
	["2001::", 23],
	["2001:db8::", 32],
	["2002::", 16],
	["2620:4f:8000::", 48],
	["3fff::", 20],
] as const)
	reserved.addSubnet(addr, bits, "ipv6");

export function publicAddress(address: string) {
	if (isIP(address) === 4) return !reserved.check(address);
	return isIP(address) === 6 && globalV6.check(address, "ipv6") && !reserved.check(address, "ipv6");
}

export function destination(raw: string, base?: URL): URL {
	const url = URL.parse(raw, base);
	if (
		!url ||
		url.href.length > URL_LIMIT ||
		!["https:", "http:"].includes(url.protocol) ||
		url.username ||
		url.password
	)
		throw new RequestError("blocked_url");
	const host = url.hostname.replace(/^\[|\]$|\.$/g, "");
	if (
		isIP(host)
			? !publicAddress(host)
			: !host.includes(".") || /(?:^|\.)(?:localhost|local|internal|home\.arpa)$/.test(host)
	)
		throw new RequestError("blocked_url");
	url.hash = "";
	return url;
}

// Resolve *inside* the socket's lookup, never check then let a second lookup choose the peer.
// Literal addresses bypass Node's lookup hook, so destination also checks them before each hop.
export const publicLookup: LookupFunction = (host, options, done) => {
	dns.lookup(host, { all: true }, (error, addresses) => {
		if (error) return done(error, "", 0);
		if (!addresses.length || addresses.some(({ address }) => !publicAddress(address)))
			return done(new RequestError("blocked_url"), "", 0);
		if (options.all) done(null, addresses);
		else done(null, addresses[0].address, addresses[0].family);
	});
};

export async function readBody(response: IncomingMessage): Promise<string> {
	const encoding = response.headers["content-encoding"]?.toLowerCase() ?? "identity";
	if (encoding !== "identity" && encoding !== "gzip") throw new RequestError("unsupported_content");
	if (Number(response.headers["content-length"]) > BYTE_LIMIT) throw new RequestError("too_large");
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of response) {
		total += chunk.length;
		if (total > BYTE_LIMIT) throw new RequestError("too_large");
		chunks.push(chunk);
	}
	const data = Buffer.concat(chunks);
	if (encoding === "identity") return data.toString("utf8");
	try {
		return (await unzip(data, { maxOutputLength: BYTE_LIMIT })).toString("utf8");
	} catch (error) {
		throw new RequestError(error instanceof RangeError ? "too_large" : "bad_response");
	}
}

export type Get = (
	url: URL,
	headers: Record<string, string>,
	signal: AbortSignal,
) => Promise<{ status: number; location?: string; type?: string; body: string }>;

// One GET only, with no redirect, proxy, cookie jar, shared socket or ambient credentials.
export const get: Get = async (url, headers, signal) => {
	const request = url.protocol === "https:" ? httpsGet : httpGet;
	const response = await new Promise<IncomingMessage>((resolve, reject) => {
		request(
			url,
			{
				headers: { ...headers, "Accept-Encoding": "gzip", "User-Agent": "RoamTools/0.1" },
				signal,
				agent: false,
				lookup: publicLookup,
			},
			resolve,
		).on("error", reject);
	});
	try {
		const status = response.statusCode ?? 0;
		const type = response.headers["content-type"]?.split(";")[0].trim().toLowerCase();
		const body = status === 200 ? await readBody(response) : "";
		return { status, type, body, location: response.headers.location };
	} finally {
		response.destroy();
	}
};

export function requireSuccess(status: number) {
	if (status !== 200) throw new RequestError(status === 429 ? "rate_limited" : "http", status);
}
