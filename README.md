# SOA Shop

A small online-ordering system built to demonstrate service-oriented / microservice
architecture: a secured REST API, load-balanced gateways, a message broker, event
streaming, a serverless function, live server-side notifications and micro frontends,
all running in Docker.

![App](soa-shop/docs/images/app-screenshot.png)

## Run it

Requirements: Docker Desktop (about 4-6 GB of free RAM).

```bash
cp .env.example .env        # then put a long random value in JWT_SECRET
docker compose up --build
```

The first start takes a few minutes (images are downloaded and built). Then open:

| URL | What |
|---|---|
| http://localhost:8080 | The web app (users: `ana` / `parola123`, `admin` / `admin123`) |
| http://localhost:15672 | RabbitMQ management UI (`guest` / `guest`) |

Stop everything with `docker compose down`.

## Architecture

| Component | Tech | Role |
|---|---|---|
| `nginx` | nginx | Load balancer for the two gateways, serves the frontends |
| `gateway-1`, `gateway-2` | Node.js, Express, Socket.IO | JWT authentication, routing to services, WebSockets |
| `auth` | Node.js | Checks passwords (bcrypt), issues JWTs |
| `orders` | Node.js | Creates orders, sends commands to RabbitMQ, publishes events to Kafka |
| `inventory` | Node.js | Keeps stock, handles reservation commands from RabbitMQ |
| `notifications` | Node.js | Consumes Kafka events, pushes messages to users via Redis + Socket.IO |
| `invoice-function` | Node.js | FaaS: `handler.js` invoked in an isolated process for each `OrderConfirmed` event |
| `rabbitmq` | RabbitMQ | Message broker (commands) |
| `kafka` | Apache Kafka (KRaft) | Event streaming (events) |
| `redis` | Redis | Pub/sub linking the WebSockets of all gateways |
| `shell`, `mfe-orders`, `mfe-notifications` | React, Vite | Shell app + two micro frontends loaded at runtime as Web Components |

Diagrams (C4 + UML): [docs/architecture.md](soa-shop/docs/architecture.md)

## REST API (through `http://localhost:8080`)

All routes except login need `Authorization: Bearer <token>`.

| Method | Path | Who | Description |
|---|---|---|---|
| POST | `/api/auth/login` | anyone | `{ username, password }` -> `{ token }` |
| GET | `/api/inventory` | user | All products and stock |
| GET | `/api/inventory/:product` | user | Stock of one product |
| PUT | `/api/inventory/:product` | admin | `{ quantity }` sets stock |
| GET | `/api/orders` | user | Own orders (admin: all) |
| POST | `/api/orders` | user | `{ product, quantity }` -> `202 Accepted`, processed asynchronously |

## Project structure

```
docker-compose.yml        all containers
nginx/                    load balancer config
gateway/                  API gateway (JWT, routing, Socket.IO + Redis adapter)
services/
  auth/  orders/  inventory/  notifications/  invoice-function/
frontend/
  shell/  mfe-orders/  mfe-notifications/
docs/                     architecture.md + diagram images
```
