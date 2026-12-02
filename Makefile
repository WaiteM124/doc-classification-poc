PYTHON ?= python3
PIP ?= pip
IMAGE ?= ai-project:dev
APP_ENV ?= local
export APP_ENV

.PHONY: install lint format typecheck test eval docker-build run generate frontend-build frontend-dev

install:
	$(PIP) install -e ".[dev]" --break-system-packages 2>/dev/null || $(PIP) install -e ".[dev]"
	pre-commit install

lint:
	ruff check .
	ruff format --check .

format:
	ruff format .

typecheck:
	mypy src

test:
	pytest -q

eval:
	$(PYTHON) evals/run_offline.py

generate:
	$(PYTHON) scripts/generate_corpus.py

docker-build:
	docker build -t $(IMAGE) .

run:
	uvicorn backend.main:app --reload --port 8000

frontend-dev:
	cd frontend && npm run dev

frontend-build:
	cd frontend && npm run build
