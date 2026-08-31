#!/usr/bin/env sh
set -eu

base_url='http://127.0.0.1:7070/hello.txt'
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

trap cleanup EXIT INT TERM
docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true

docker compose up --detach --build

ready=false
for _attempt in $(seq 1 60); do
	if request vancouver vancouver-first &&
		grep -Eq '^HTTP/[^ ]+ 200' "$temp_dir/vancouver-first.headers" &&
		grep -Fxq 'hello from object-edge' "$temp_dir/vancouver-first.body"; then
		ready=true
		break
	fi
	sleep 1
done

[ "$ready" = true ] || fail 'The demo did not become ready'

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

grep -Fxq 'hello from object-edge' "$temp_dir/vancouver-second.body" ||
	fail 'The second Vancouver response body was incorrect'
grep -Fxq 'hello from object-edge' "$temp_dir/toronto-first.body" ||
	fail 'The Toronto response body was incorrect'

echo 'Docker Compose demo verified: Vancouver MISS -> HIT, Toronto MISS'
