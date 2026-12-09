#!/bin/sh
set -e

echo "Running database migrations..."
npx prisma migrate deploy

echo "Starting supervisord (redis, mediamtx, backend)..."
exec supervisord -c /etc/supervisor/conf.d/supervisord.conf
