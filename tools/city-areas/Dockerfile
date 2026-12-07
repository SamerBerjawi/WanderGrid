# City area builder for the 3D city map (see README.md). Builds areas from worldwide open data on request
# from the WanderGrid server and writes them to /areas (mount the same folder the app reads, read-write here).
FROM python:3.12-slim
# Node runs street_detail.cjs (OpenStreetMap kerbs, markings and furniture for Brussels squares); rasterio's GDAL needs
# libexpat, which the slim image leaves out; osmium-tool cuts squares out of downloaded Geofabrik extracts.
RUN apt-get update && apt-get install -y --no-install-recommends nodejs libexpat1 osmium-tool && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY *.py *.cjs ./
ENV AREAS_DIR=/areas CACHE_DIR=/cache PORT=8095 PYTHONUNBUFFERED=1
EXPOSE 8095
HEALTHCHECK --interval=30s --timeout=3s CMD python -c "import urllib.request,sys; urllib.request.urlopen('http://localhost:8095/health', timeout=2)" || exit 1
CMD ["python", "builder.py"]
