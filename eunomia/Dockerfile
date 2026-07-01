FROM python:3.11-slim

RUN pip install --no-cache-dir requests pandas sqlalchemy psycopg2-binary

COPY load_eunomia.py /load_eunomia.py
CMD ["python", "/load_eunomia.py"]
