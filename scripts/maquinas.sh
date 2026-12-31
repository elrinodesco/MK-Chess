#!/bin/bash
# maquinas.sh <máximo> <mínimo>: cuántas máquinas puede usar una medición, como lista para la matriz.
# GitHub da 20 a la vez para todo el repositorio: se cuentan las que usan o esperan los otros trabajos y se
# dejan 2 libres, para que el bot de Lichess nunca haga cola detrás de una medición.
# Necesita GH_TOKEN, GITHUB_REPOSITORY y GITHUB_RUN_ID.
OCUPADAS=0
for estado in in_progress queued; do
  for r in $(gh api "repos/$GITHUB_REPOSITORY/actions/runs?status=$estado&per_page=50" --jq '.workflow_runs[].id' || true); do
    [ "$r" = "$GITHUB_RUN_ID" ] && continue
    n=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$r/jobs?per_page=100" --jq '[.jobs[] | select(.status != "completed")] | length') || n=0
    OCUPADAS=$((OCUPADAS + n))
  done
done
N=$((18 - OCUPADAS)); [ $N -gt "$1" ] && N=$1; [ $N -lt "$2" ] && N=$2
echo "otros trabajos usan o esperan $OCUPADAS máquinas; esta medición usa $N" >&2
echo "maquinas=[$(seq -s, 1 $N)]"
