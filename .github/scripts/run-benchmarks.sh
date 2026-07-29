#!/usr/bin/env bash
set -euo pipefail

checkout=${1:-.}
count=${BENCH_COUNT:-6}
benchtime=${BENCH_TIME:-1s}
fixed_benchtime=${BENCH_FIXED_TIME:-20x}
profile=${BENCH_PROFILE:-full}
names_file=${BENCH_NAMES_FILE:-}
list_only=${BENCH_LIST:-0}

aggregate_mutation_pattern='^BenchmarkGessAggregateScalingSteadyStateMutations$/^modify-input$/^streams=8$/^items=1024$/^rules=8$'

smoke_patterns=(
  '^BenchmarkSessionExplainLogRecording$'
  '^BenchmarkSessionAssertNoExplainLog$'
  '^BenchmarkClaimsTriageGessSessionCycle$'
  '^BenchmarkGessSteadyStateRuleCreatedFacts$/^streams=8$/^limit=64$/^rules=48$/^final-facts=2096$/^fired=2088$'
  '^BenchmarkGessNegationScalingSeedRun$/^streams=8$/^customers=1024$/^block-every=2$/^rules=8$/^final-facts=12288$/^fired=4096$'
)

full_patterns=(
  "${smoke_patterns[@]}"
  "$aggregate_mutation_pattern"
  '^BenchmarkGessMannersSessionRun$/^guests=64$'
  '^BenchmarkSnapshotQueryAllScaling$/^facts=10000$'
  '^BenchmarkSessionForkCorpusScale$'
  '^BenchmarkSessionWhatIfCorpusScale$'
  '^BenchmarkBackchainDemandSupportChurn$/^active=1024$'
)

extended_patterns=(
  "${full_patterns[@]}"
  '^BenchmarkGessMannersSessionRun$/^guests=16$'
  '^BenchmarkGessMannersSessionRun$/^guests=32$'
  '^BenchmarkGessMannersSessionRun$/^guests=128$'
  '^BenchmarkSnapshotQueryAllScaling$/^facts=100000$'
  '^BenchmarkBackchainDemandSupportChurn$/^active=1$'
  '^BenchmarkBackchainDemandSupportChurn$/^active=128$'
)

benchmark_name_to_pattern() {
  local name=$1
  local segments=()
  local pattern

  if [[ $name =~ ^(.*)-[0-9]+$ ]]; then
    name=${BASH_REMATCH[1]}
  fi
  IFS='/' read -r -a segments <<< "$name"
  if [[ ${#segments[@]} -eq 0 || -z ${segments[0]} ]]; then
    echo "invalid benchmark name: $1" >&2
    return 2
  fi

  pattern="^Benchmark${segments[0]}$"
  for segment in "${segments[@]:1}"; do
    pattern+="/^${segment}$"
  done
  printf '%s\n' "$pattern"
}

if [[ -n $names_file ]]; then
  if [[ ! -s $names_file ]]; then
    echo "benchmark names file is missing or empty: $names_file" >&2
    exit 2
  fi
  patterns=()
  retry_full=0
  while IFS= read -r name; do
    [[ -z $name ]] && continue
    if [[ $name == __full__ ]]; then
      retry_full=1
      continue
    fi
    patterns+=("$(benchmark_name_to_pattern "$name")")
  done < "$names_file"
  if [[ $retry_full == 1 ]]; then
    case "$profile" in
      full) patterns=("${full_patterns[@]}") ;;
      extended) patterns=("${extended_patterns[@]}") ;;
      *)
        echo "full retry is unsupported for benchmark profile: $profile" >&2
        exit 2
        ;;
    esac
  fi
else
  case "$profile" in
    smoke) patterns=("${smoke_patterns[@]}") ;;
    full) patterns=("${full_patterns[@]}") ;;
    extended) patterns=("${extended_patterns[@]}") ;;
    *)
      echo "unknown benchmark profile: $profile" >&2
      exit 2
      ;;
  esac
fi

cd "$checkout"
for pattern in "${patterns[@]}"; do
  pattern_benchtime=$benchtime
  if [[ $pattern == "$aggregate_mutation_pattern" ]]; then
    pattern_benchtime=$fixed_benchtime
  fi

  if [[ $list_only == 1 ]]; then
    printf '%s\t%s\n' "$pattern_benchtime" "$pattern"
    continue
  fi

  if ! output=$(go test ./internal/engine \
    -run '^$' \
    -bench "$pattern" \
    -benchmem \
    -benchtime "$pattern_benchtime" \
    -count "$count" 2>&1); then
    printf '%s\n' "$output"
    exit 1
  fi

  printf '%s\n' "$output"
  if ! grep -Eq '^Benchmark[^[:space:]]+[[:space:]]+[[:digit:]]+' <<< "$output"; then
    echo "benchmark pattern matched no results: $pattern" >&2
    exit 1
  fi
done
