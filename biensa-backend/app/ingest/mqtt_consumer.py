"""Cliente MQTT 3.1.1 sobre TLS (8883, ca.crt). Garantías:
 - Sesión persistente (clean_session=False, client_id fijo): el broker encola QoS1 mientras el backend está caído.
 - manual_ack=True: el PUBACK se envía SOLO tras confirmar la transacción en PostgreSQL (si el proceso muere antes, el broker reentrega).
 - Un único worker procesa en orden; el límite max_inflight_messages del broker da contrapresión natural.
"""
import asyncio, logging, ssl
import paho.mqtt.client as mqtt
from ..config import Settings
from .service import IngestService

log = logging.getLogger("biensa.mqtt")
TOPICS = ["biensa/v1/+/tele", "biensa/v1/+/sync", "biensa/v1/+/alert", "biensa/v1/+/status"]


class MqttConsumer:
    def __init__(self, s: Settings, service: IngestService):
        self.s, self.service = s, service
        self.connected = False
        self.queue: asyncio.Queue = asyncio.Queue(maxsize=500)
        self._task: asyncio.Task | None = None
        self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=s.mqtt_client_id, protocol=mqtt.MQTTv311,
                                  clean_session=False, manual_ack=True)
        self.client.username_pw_set(s.mqtt_user, s.mqtt_password.get_secret_value())
        self.client.tls_set(ca_certs=s.mqtt_ca_file, tls_version=ssl.PROTOCOL_TLS_CLIENT)   # verifica cadena + nombre (SAN)
        self.client.reconnect_delay_set(1, 60)
        self.client.on_connect, self.client.on_disconnect, self.client.on_message = self._on_connect, self._on_disconnect, self._on_message

    def start(self, loop: asyncio.AbstractEventLoop):
        self._loop = loop
        self._task = loop.create_task(self._worker())
        self.client.connect_async(self.s.mqtt_host, self.s.mqtt_port, keepalive=30)
        self.client.loop_start()

    async def stop(self):
        self.client.disconnect(); self.client.loop_stop()
        if self._task:
            self._task.cancel()

    # ---- hilo de red de paho ----
    def _on_connect(self, c, ud, flags, rc, props):
        if rc.is_failure:
            log.error("CONNACK rechazado: %s", rc); return
        self.connected = True
        for t in TOPICS:
            c.subscribe(t, qos=1)     # al re-suscribir, el broker reenvía el status retenido (estado actual de cada dispositivo)
        log.info("MQTT conectado (session_present=%s)", flags.session_present)

    def _on_disconnect(self, c, ud, flags, rc, props):
        self.connected = False
        log.warning("MQTT desconectado: %s", rc)

    def _on_message(self, c, ud, msg):
        self._loop.call_soon_threadsafe(self._enqueue, msg)

    def _enqueue(self, msg):
        try: self.queue.put_nowait(msg)
        except asyncio.QueueFull: log.error("cola llena: mensaje sin ACK, el broker lo reentregará (%s)", msg.topic)

    # ---- bucle asyncio ----
    async def _worker(self):
        delay = 1.0
        while True:
            msg = await self.queue.get()
            while True:
                try:
                    await self.service.handle(msg.topic, bytes(msg.payload), retained=bool(msg.retain))
                    self.client.ack(msg.mid, msg.qos)         # solo ahora el broker libera el mensaje
                    delay = 1.0
                    break
                except asyncio.CancelledError:
                    raise
                except Exception:                              # BD caída, etc.: reintentar SIN confirmar
                    log.exception("fallo persistiendo %s; reintento en %.0fs", msg.topic, delay)
                    await asyncio.sleep(delay); delay = min(delay * 2, 30)
