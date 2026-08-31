#!/usr/bin/env sh
set -eu

base_url='http://127.0.0.1:7070/hello.txt'
health_url='http://127.0.0.1:7070/health'
temp_dir=$(mktemp -d)

cleanup() {
	docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true
	rm -rf "$temp_dir"
}

print_response() {
	name=$1
	if [ -f "$temp_dir/$name.headers" ]; then
		echo "--- $name headers ---" >&2
		cat "$temp_dir/$name.headers" >&2
	fi
	if [ -f "$temp_dir/$name.body" ]; then
		echo "--- $name body ---" >&2
		cat "$temp_dir/$name.body" >&2
		echo >&2
	fi
}

fail() {
	echo "$1" >&2
	response_name=${2:-}
	if [ -n "$response_name" ]; then
		print_response "$response_name"
	fi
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

assert_status() {
	name=$1
	status=$2
	tr -d '\r' < "$temp_dir/$name.headers" |
		grep -Eq "^HTTP/[^ ]+ ${status}( |$)" ||
		fail "Expected HTTP $status for $name" "$name"
}

assert_header() {
	name=$1
	header=$2
	value=$3
	tr -d '\r' < "$temp_dir/$name.headers" |
		grep -Fxiq "$header: $value" ||
		fail "Expected $header: $value for $name" "$name"
}

assert_body() {
	name=$1
	grep -Fxq 'hello from object-edge' "$temp_dir/$name.body" ||
		fail "The response body was incorrect for $name" "$name"
}

wait_for_seed() {
	container_id=$(docker compose ps --all --quiet minio-init)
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

clear_edge_caches() {
	docker compose exec --no-TTY edge-vancouver sh -c 'rm -rf /app/.cache/*'
	docker compose exec --no-TTY edge-toronto sh -c 'rm -rf /app/.cache/*'
}

trap cleanup EXIT INT TERM
docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true

docker compose up --detach --build
wait_for_seed
wait_for_router
clear_edge_caches

request vancouver vancouver-first
request vancouver vancouver-second
request toronto toronto-first

for response_name in vancouver-first vancouver-second toronto-first; do
	assert_status "$response_name" 200
	assert_body "$response_name"
done

assert_header vancouver-first x-cache MISS
assert_header vancouver-first x-edge-pop vancouver
assert_header vancouver-first x-router-pop vancouver
assert_header vancouver-second x-cache HIT
assert_header vancouver-second x-edge-pop vancouver
assert_header toronto-first x-cache MISS
assert_header toronto-first x-edge-pop toronto
assert_header toronto-first x-router-pop toronto

echo 'Docker Compose demo verified: Vancouver MISS -> HIT, Toronto MISS'
