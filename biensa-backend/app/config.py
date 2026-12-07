from functools import lru_cache
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # --- PostgreSQL: un DSN por rol (mínimo privilegio) ---
    db_ingest_dsn: str
    db_api_dsn: str
    db_identity_dsn: str

    # --- MQTT (broker Fase 2) ---
    mqtt_enabled: bool = True
    mqtt_host: str = "broker.biensa.local"      # debe estar en el SAN del certificado del servidor
    mqtt_port: int = 8883
    mqtt_user: str = "backend"
    mqtt_password: SecretStr = SecretStr("")
    mqtt_ca_file: str = "/certs/ca.crt"
    mqtt_client_id: str = "backend"             # una sola instancia: use_username_as_clientid desplaza duplicados
    alert_stale_s: int = 300                    # alerta más vieja que esto => histórica (sin push)
    local_tz: str = "America/Guayaquil"
    
    # --- Seguridad ---
    jwt_secret: SecretStr                       # >= 32 bytes aleatorios
    jwt_issuer: str = "biensa"
    jwt_audience: str = "biensa-api"
    access_ttl_min: int = 15
    refresh_ttl_days: int = 7
    refresh_grace_s: int = 10 
    max_failed_logins: int = 5
    temp_password_hours: int = 168              # vigencia de la contraseña temporal del paciente (brigadas: acceso espaciado)
    lockout_min: int = 15
    pii_key_b64: SecretStr                      # 32 B en base64 (AES-256-GCM)
    pii_index_key_b64: SecretStr                # 32 B en base64 (HMAC índice ciego)
    cors_origins: list[str] = []                # origen del frontend (Fase 4)
    docs_enabled: bool = False


@lru_cache
def get_settings() -> Settings:
    return Settings()
