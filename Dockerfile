# Version en ligne du terminal : un seul conteneur avec l'interface (Next.js) et le serveur Python.
# Seul le port de l'interface est exposé ; le serveur Python reste interne (127.0.0.1:8000).

FROM node:22-slim AS front
WORKDIR /front
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 NODE_ENV=production DATABASE_PATH=/data/terminal.db PORT=10000
COPY --from=front /usr/local/bin/node /usr/local/bin/node
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app ./app
WORKDIR /app/frontend
COPY --from=front /front/.next/standalone ./
COPY --from=front /front/.next/static ./.next/static
COPY deploy/start-cloud.sh /app/start-cloud.sh
RUN mkdir -p /data && chmod +x /app/start-cloud.sh
EXPOSE 10000
CMD ["/app/start-cloud.sh"]
