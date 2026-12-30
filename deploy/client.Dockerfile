# The built website behind nginx, which also passes /api to the backend. Build it from the project folder:
#   docker build -f deploy/client.Dockerfile -t easyfix-web .
FROM node:24-alpine AS build
WORKDIR /srv/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client ./
# These values become part of the public website. Never pass a secret here.
ARG VITE_API_URL="" VITE_WS_URL="" VITE_LIVE_UPDATES="" VITE_MAP_PROVIDER="" VITE_GOOGLE_MAPS_API_KEY="" VITE_OSM_TILE_URL="" VITE_OSM_ATTRIBUTION="" VITE_SATELLITE_TILE_URL="" VITE_SATELLITE_ATTRIBUTION=""
RUN npm run build

FROM nginxinc/nginx-unprivileged:stable-alpine
ENV PORT=8080 BACKEND_URL=http://api:8000 NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
COPY deploy/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /srv/client/dist /usr/share/nginx/html
EXPOSE 8080
