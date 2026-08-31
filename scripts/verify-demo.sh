#!/usr/bin/env sh
set -eu

base_url='http://127.0.0.1:7070/hello.txt'
health_url='http://127.0.0.1:7070/health'
temp_dir=$(mktemp -d)

cleanup() {
	docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true
	rm -rf "$temp_dir"
}

fail() {
	echo "$1" >&2
	docker compose logs >&2 || true
	exit 1
}

request() {
	pop=$1
	name=$2
	curl \
		--silent \
		--show-error \
		--dump-header "$temp_dir/$name.headers" \
		--output "$temp_dir/$name.body" \
		--header "x-demo-pop: $pop" \
		"$base_url"
}

assert_header() {
	name=$1
	header=$2
	value=$3
	grep -Eiq "^${header}: ${value}\r?$" "$temp_dir/$name.headers" ||
		fail "Expected $header: $value for $name"
}

wait_for_seed() {
	container_id=$(docker compose ps --quiet minio-init)
	[ -n "$container_id" ] || fail 'The MinIO seed container was not created'

	for _attempt in $(seq 1 60); do
		status=$(docker inspect --format '{{.State.Status}}' "$container_id")
		if [ "$status" = 'exited' ]; then
			exit_code=$(docker inspect --format '{{.State.ExitCode}}' "$container_id")
			[ "$exit_code" = '0' ] || fail "The MinIO seed container exited with code $exit_code"
			return
		fi
		sleep 1
	done

	fail 'The MinIO seed container did not finish'
}

wait_for_router() {
	for _attempt in $(seq 1 60); do
		if curl \
			--fail \
			--silent \
			--show-error \
			--header 'x-demo-pop: vancouver' \
			"$health_url" | grep -Fxq 'ok'; then
			return
		fi
		sleep 1
	done

	fail 'The router and Vancouver edge did not become ready'
}

trap cleanup EXIT INT TERM
docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true

docker compose up --detach --build
wait_for_seed
wait_for_router

request vancouver vancouver-first
request vancouver vancouver-second
request toronto toronto-first

assert_header vancouver-first x-cache MISS
assert_header vancouver-first x-edge-pop vancouver
assert_header vancouver-first x-router-pop vancouver
assert_header vancouver-second x-cache HIT
assert_header vancouver-second x-edge-pop vancouver
assert_header toronto-first x-cache MISS
assert_header toronto-first x-edge-pop toronto
assert_header toronto-first x-router-pop toronto

grep -Fxq 'hello from object-edge' "$temp_dir/vancouver-first.body" ||
	fail 'The first Vancouver response body was incorrect'
grep -Fxq 'hello from object-edge' "$temp_dir/vancouver-second.body" ||
	fail 'The second Vancouver response body was incorrect'
grep -Fxq 'hello from object-edge' "$temp_dir/toronto-first.body" ||
	fail 'The Toronto response body was incorrect'

echo 'Docker Compose demo verified: Vancouver MISS -> HIT, Toronto MISS'
