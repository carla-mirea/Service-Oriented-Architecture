# SOA Shop - Architecture

The diagrams are written in [PlantUML](https://plantuml.com/) (C4 diagrams use the
[C4-PlantUML](https://github.com/plantuml-stdlib/C4-PlantUML) standard library).
Sources are in [`diagrams/`](diagrams), rendered images in [`images/`](images).

## 1. C4 - Level 1: System context

Who uses the system and what it does, without technical details.

![System context](images/c4-1-context.png)

## 2. C4 - Level 2: Containers

The deployable pieces (each one runs in its own Docker container) and how they communicate.

![Containers](images/c4-2-containers.png)

- **Synchronous (REST):** browser -> nginx -> one of the two API gateways -> auth / orders / inventory.
- **Commands (RabbitMQ):** Orders asks Inventory to reserve stock; Inventory replies on a second queue.
- **Events (Kafka):** Orders publishes `OrderCreated`, `OrderConfirmed`, `OrderRejected`; Notifications and the
  invoice function each read every event (separate consumer groups).
- **Server push (Socket.IO + Redis):** Notifications emits to a user's room through Redis; the gateway that holds
  that user's WebSocket delivers the message.

## 3. C4 - Level 3: Components of the API gateway

![Gateway components](images/c4-3-components-gateway.png)

## 4. UML sequence diagram: placing an order

![Sequence - placing an order](images/uml-sequence-place-order.png)

## 5. UML deployment diagram (Docker Compose)

![Deployment](images/uml-deployment.png)

## 6. Which technology covers which requirement

| Requirement | Where |
|---|---|
| Secured REST API | `gateway/index.js` (JWT check), `services/auth` (issues JWT), 403 rules in `inventory` and `orders` |
| Scalability | `nginx/nginx.conf` (load balancer), `gateway-1` + `gateway-2`, Redis adapter in `gateway/index.js` |
| Message broker | RabbitMQ queues `inventory.reserve` / `inventory.results` (`orders`, `inventory`) |
| Event streaming | Kafka topics `orders.events` / `invoices.events` (`orders`, `notifications`, `invoice-function`) |
| FaaS | `services/invoice-function` (`handler.js` = the function, `runtime.js` = trigger + isolated invocation) |
| Web app + server notifications | `frontend/*`, Socket.IO in the gateway, `notifications` service |
| Micro frontends | `frontend/shell` loads `mfe-orders` and `mfe-notifications` at runtime (Web Components) |
| Containers | `docker-compose.yml` + one `Dockerfile` per component |

## Regenerating the images

With Java and Graphviz installed:

```bash
cd docs/diagrams
java -jar plantuml.jar -tpng -o ../images *.puml
```

Or paste a `.puml` file into the online editor at https://www.plantuml.com/plantuml.
