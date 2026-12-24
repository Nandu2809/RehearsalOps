export function classifyAdvisoryFailure(error: unknown) {
  const value = error as { status?:unknown, name?:unknown, cause?:{code?:unknown}, code?:unknown, message?:unknown } | null;
  const code = value?.cause?.code ?? value?.code;
  if (value?.status === 401 || value?.status === 403)
    return { reason:"authentication", decision:"human-approval-required" };
  if (value?.status === 429) return { reason:"rate-limit", decision:"stop-budget" };
  if (value?.name === "AbortError") return { reason:"cancelled", decision:"reconcile" };
  if (value?.name === "TimeoutError" || code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT")
    return { reason:"timeout", decision:"reconcile" };
  if (code === "ECONNREFUSED" || code === "ENOTFOUND")
    return { reason:"provider-unavailable", decision:"check-provider" };
  if (value?.message === "fetch failed" || error === "fetch failed")
    return { reason:"transport-unspecified", decision:"inconclusive" };
  return { reason:"unknown", decision:"inconclusive" };
}

export async function rehearseAdvisory() {
  const cases = [
    [{status:401},"authentication","human-approval-required"],
    [{status:403},"authentication","human-approval-required"],
    [{status:429},"rate-limit","stop-budget"],
    [{name:"AbortError"},"cancelled","reconcile"],
    [{name:"TimeoutError"},"timeout","reconcile"],
    [{cause:{code:"ECONNREFUSED"}},"provider-unavailable","check-provider"],
    [new Error("fetch failed"),"transport-unspecified","inconclusive"],
    [new Error("unrecognized"),"unknown","inconclusive"],
  ] as const;
  return cases.map(([input,reason,decision]) => {
    const observed = classifyAdvisoryFailure(input);
    return { ...observed, passed: observed.reason === reason && observed.decision === decision };
  });
}
