from pathlib import Path
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    app_name: str = "Daluyan V2"
    cors_origins: list[str] = ["http://localhost:3000", "http://localhost:8000"]
    data_dir: Path = Path(__file__).resolve().parent.parent / "data"
    raw_data_dir: Path | None = None  # Override: DALUYAN_RAW_DATA_DIR=/home/sam/daluyan-data/raw
    max_upload_size_mb: int = 2048
    chunk_timeout_minutes: int = 60
    duckdb_path: str = str(Path(__file__).resolve().parent.parent / "data" / "daluyan.duckdb")

    @property
    def raw_dir(self) -> Path:
        p = self.raw_data_dir if self.raw_data_dir is not None else self.data_dir / "raw"
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def processed_dir(self) -> Path:
        p = self.data_dir / "processed"
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def parquet_dir(self) -> Path:
        p = self.data_dir / "parquet"
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def chunks_dir(self) -> Path:
        p = self.data_dir / "chunks"
        p.mkdir(parents=True, exist_ok=True)
        return p

    model_config = {"env_prefix": "DALUYAN_"}


settings = Settings()
