FROM python:3.12-slim
RUN useradd -r -u 10001 biensa
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
USER biensa
# UN solo worker: el consumidor MQTT usa client_id fijo (dos conexiones con el mismo usuario se desplazan mutuamente)
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--proxy-headers"]
