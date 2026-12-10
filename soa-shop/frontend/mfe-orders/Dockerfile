# Stage 1: build the app with Node.js
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npm run build

# Stage 2: serve only the built files with a tiny nginx image
FROM nginx:1.27-alpine
COPY --from=build /app/dist /usr/share/nginx/html
