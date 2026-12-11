#!/bin/sh
set -eu

until ollama list >/dev/null 2>&1; do
  sleep 2
done

ollama pull "$EMBEDDING_MODEL"
ollama pull "$LLM_MODEL"
