export function providerFailure(provider,message,code) {
  const reason=typeof message==='string'?message:'提供方未返回错误详情';
  const machineCode=typeof code==='string'?code:Object.keys(code ?? {}).join(' ');
  if(/usageLimitExceeded|rateLimitExceeded|insufficient_quota|resource_exhausted|quota[_ ]exceeded|usage limit|rate limit|quota exhausted/i.test(machineCode+' '+reason)) {
    return new Error(provider+' 额度或速率受限。请查看该账号的额度窗口后再继续。提供方返回 '+reason);
  }
  return new Error(reason);
}
