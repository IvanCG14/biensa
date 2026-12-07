FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

FROM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run i18n:check && npm run build          # el build FALLA si es/qu pierden paridad de claves

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -S biensa && adduser -S biensa -G biensa
COPY --from=build --chown=biensa:biensa /app/.next/standalone ./
COPY --from=build --chown=biensa:biensa /app/.next/static ./.next/static
COPY --from=build --chown=biensa:biensa /app/public ./public
USER biensa
EXPOSE 3000
CMD ["node", "server.js"]
