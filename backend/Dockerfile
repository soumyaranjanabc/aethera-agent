FROM python:3.12-slim

WORKDIR /app

RUN useradd --create-home --uid 10001 aethera

COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

COPY shared/action.schema.json /app/shared/action.schema.json
COPY backend/app /app/backend/app

ENV PYTHONPATH=/app/backend
ENV AETHERA_ACTION_SCHEMA=/app/shared/action.schema.json
ENV PYTHONUNBUFFERED=1

USER aethera
EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
