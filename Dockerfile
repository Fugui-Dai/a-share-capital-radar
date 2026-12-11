# syntax=docker/dockerfile:1
#
# a-share-capital-radar — 生产镜像（多阶段：deps -> build -> runner）
#
# 【为什么不用 standalone 拷贝方案】
# 本项目 `next.config.ts` 目前 **没有** 配置 `output: 'standalone'`（它启用了 `cacheComponents`
# 与 `turbopack` 规则，并由 `collectLocalAllowedDevOrigins()` 动态生成 `allowedDevOrigins`），
# 因此 `.next/standalone` 产物并不存在。本镜像不改动 `next.config.ts`，改用常规方案：
#   - build 阶段：装全量依赖（含 devDependencies）后 `npm run build` 产出 `.next`；
#   - runner 阶段：`npm ci --omit=dev` 只装生产依赖，再拷贝 `.next` / `public` / `next.config.ts`。
# 若未来在 `next.config.ts` 中加入 `output: 'standalone'`，可改为仅拷贝 `.next/standalone`
# 与 `.next/static` 的瘦镜像方案（镜像体积可显著下降）。
#
# 【其它说明】
# 1. 运行镜像基于 Debian bookworm-slim 而非 alpine（glibc，规避 musl 下原生依赖的兼容风险）。
# 2. 镜像内不包含 `data/`（见 .dockerignore）：模拟账本与审计日志属运行时状态，
#    首次启动时由应用自行创建，需跨容器保留请挂载卷：`-v radar-data:/app/data`。
# 3. 本镜像直接 `next start`，不走 `scripts/dev-banner.mjs`，因此不会自动生成 `QR_OWNER_KEY`。
#    若要对局域网暴露，请显式注入 `QR_OWNER_KEY`（切勿使用固定弱口令），
#    否则所有请求都会按访客沙箱处理。
# 4. 构建期会执行 `next build`；如上游行情接口不可达，请勿在构建阶段引入数据依赖。

# ---------- 1) deps：只解析依赖，最大化利用 Docker 层缓存 ----------
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ---------- 2) build：产出 .next 构建产物 ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    CI=true
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# 运行时数据目录不入镜像，但构建/启动代码可能探测其存在，先占位。
RUN mkdir -p data && npm run build

# ---------- 3) runner：仅生产依赖 + 构建产物 ----------
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/next.config.ts ./next.config.ts
# `npm run start` 会先执行 scripts/dev-banner.mjs（打印横幅 / 校验构建新鲜度），保留以备手动调用。
COPY --from=build /app/scripts ./scripts

# 运行时状态目录（模拟账本 / 审计日志 / 缓存）——建议挂载为卷。
RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 3000

# 存活探针：命中无状态 /api/health（不读账本、不触网、不需要租户 Cookie）
HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# 等价于 `next start -p 3000 -H 0.0.0.0`；直接走本地 bin，确保只用镜像内已安装的 next，绝不联网拉包。
CMD ["node_modules/.bin/next", "start", "-p", "3000", "-H", "0.0.0.0"]
