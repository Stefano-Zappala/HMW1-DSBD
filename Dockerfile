FROM python:3.12-slim

# CONFIGURAZIONE: scelgo il servizio e preparo l'ambiente Python ================
ARG SERVICE_DIR
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app:/app/proto
WORKDIR /app

COPY ${SERVICE_DIR}/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt


COPY proto/ ./proto/
RUN case "$SERVICE_DIR" in \
        services/orders|services/portfolio) \
            pip install --no-cache-dir grpcio-tools==1.68.1 && \
            python -m grpc_tools.protoc \
                -I /app/proto \
                --python_out=/app/proto \
                --grpc_python_out=/app/proto \
                /app/proto/portfolio.proto \
            ;; \
    esac


COPY ${SERVICE_DIR}/app/ ./app/


EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
