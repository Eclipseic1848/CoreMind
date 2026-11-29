// 旧回执按原渠道复跑。当前评测默认直连官方服务，凭据的存在不参与选路。
const legacy = {
  id: "alibaba-model-studio",
  model: "deepseek-v4.1-flash-1017",
  apiKeyEnv: "DASHSCOPE_API_KEY",
  baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
};
const official = { id: "deepseek", model: "deepseek-flash", apiKeyEnv: "DEEPSEEK_API_KEY" };
export function selectPublicProvider(channel = "deepseek") {
  if (channel === official.id) return Object.freeze(official);
  if (channel === legacy.id) return Object.freeze(legacy);
  throw new Error("未知的公网评测渠道");
}

export function resolveCodingProvider(env, args) {
  const id =
    args.provider ??
    env.COREMIND_EVAL_PROVIDER ??
    env.COREMIND_GENERALIZATION_PROVIDER ??
    official.id;
  const known = [official, legacy].find((provider) => provider.id === id);
  const model = args.model ?? env.COREMIND_EVAL_MODEL ?? known?.model;
  const baseUrl = args.baseUrl ?? env.COREMIND_EVAL_BASE_URL ?? known?.baseUrl;
  const explicitKey = args.apiKeyEnv ?? env.COREMIND_EVAL_API_KEY_ENV;
  const apiKeyEnv = explicitKey ?? known?.apiKeyEnv;
  if (baseUrl && baseUrl !== known?.baseUrl && !explicitKey)
    throw new Error("自定义评测地址需要显式指定对应的 --api-key-env");
  if (
    (id === official.id && apiKeyEnv === legacy.apiKeyEnv) ||
    (id === legacy.id && apiKeyEnv === official.apiKeyEnv)
  )
    throw new Error("评测渠道与凭据环境变量不匹配");
  if (!model || !apiKeyEnv || !env[apiKeyEnv]?.trim())
    throw new Error(`缺少评测模型或其凭据（${id}，${apiKeyEnv ?? "请指定 --api-key-env"}）`);
  return { id, model, apiKeyEnv, ...(baseUrl && { baseUrl }) };
}

export const publicProvider = selectPublicProvider(process.env.COREMIND_GENERALIZATION_PROVIDER);
