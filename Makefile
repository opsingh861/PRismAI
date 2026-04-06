DOCKER_COMPOSE ?= docker compose

.PHONY: up down test logs

up:
	$(DOCKER_COMPOSE) up -d --build

down:
	$(DOCKER_COMPOSE) down --remove-orphans

test:
	pnpm test

logs:
	$(DOCKER_COMPOSE) logs -f --tail=200
