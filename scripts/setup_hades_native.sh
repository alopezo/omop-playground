#!/usr/bin/env bash
# Setup de HADES NATIVO (sin Docker), para correr CohortMethod a velocidad nativa
# en Apple Silicon. Existe porque la imagen oficial ohdsi/broadsea-hades es solo
# linux/amd64: en un Mac ARM corre emulada bajo Rosetta y el FeatureExtraction
# tarda horas. R y los paquetes de HADES SI corren nativos en arm64 (binarios de
# CRAN), asi que esto instala todo en el host y apunta a la Postgres del contenedor.
#
# Hace (idempotente):
#   1. Instala R via Homebrew si falta.
#   2. Configura R contra el JDK (R CMD javareconf) para rJava/DatabaseConnector.
#   3. Instala los paquetes HADES + driver JDBC (hades/install_hades.R).
#
# Uso (desde la raiz del repo): bash scripts/setup_hades_native.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export DATABASECONNECTOR_JAR_FOLDER="$PWD/hades/jdbc"

echo "### 1. R nativo"
if ! command -v Rscript >/dev/null 2>&1; then
  command -v brew >/dev/null 2>&1 || { echo "Falta Homebrew (https://brew.sh)"; exit 1; }
  echo "  instalando R con Homebrew..."
  HOMEBREW_NO_AUTO_UPDATE=1 brew install r
fi
echo "  $(Rscript -e 'cat(R.version.string, "-", R.version$arch)')"

echo "### 2. Configurar R contra el JDK (rJava)"
if [ -x /usr/libexec/java_home ]; then
  JAVA_HOME="$(/usr/libexec/java_home 2>/dev/null || true)"
  export JAVA_HOME
  echo "  JAVA_HOME=$JAVA_HOME"
fi
# R de Homebrew vive en /opt/homebrew (escribible por el usuario) -> sin sudo.
R CMD javareconf >/dev/null 2>&1 || echo "  (aviso: javareconf tuvo warnings; seguimos)"

echo "### 3. Paquetes HADES + driver JDBC (en $DATABASECONNECTOR_JAR_FOLDER)"
Rscript hades/install_hades.R

echo "### LISTO. HADES nativo preparado. Para correr el analisis:"
echo "    bash scripts/run_hades_native.sh"
