/** Setu compiler — the C++ runtime shim (WP-090).
 *
 * The emitted C++ calls a handful of helpers the target does not have natively: the printable
 * form of a value and `print`, structural equality, the arithmetic and comparison operators as
 * one named helper each, the bounds-checked index, the Option and Result constructors and their
 * accessors, the RAII guard a `defer` becomes, and the two helpers that report the paths the
 * backend could not map. This module is those helpers, as one self-contained piece of C++ that
 * the emitter places in the emitted file (option `runtime: "inline"`, the default), so the
 * emitted program compiles on its own with nothing else to install.
 *
 * Why a string and not C++. The shim is *emitted text*, not compiler code: the compiler never
 * compiles it, the emitted program does. Keeping it as a string keeps the emitted module a
 * single `.cpp` file that `g++ -std=c++23 module.cpp` accepts on its own — no second file, no
 * build system, no include path to resolve.
 *
 * ## Names
 *
 * Every helper is a function in the namespace `setu_rt`, which is a sibling of the `setu`
 * namespace the emitted module lives in. A Setu declaration is emitted inside `namespace setu`,
 * so no Setu name can collide with a helper, and the emitted code names a helper with its
 * qualified name (`setu_rt::show(x)`). The only name the shim adds to the global namespace is
 * `setu_rt` itself.
 *
 * ## The value model
 *
 * The backend is typed: a Setu `int` is `std::int64_t`, a `string` is `std::string`, an
 * `Option[T]` is `std::optional<T>` and a `Result[T, E]` is `std::expected<T, E>`, and the
 * helpers below are templates over whatever type they are handed. The shim also defines one
 * *erased* type, `setu_rt::Value`, a `std::variant` of the primitives, for the two places the
 * source leaves the type to inference: a parameter or local the source did not annotate (E9309),
 * and the value a helper returns when the backend could not map a call or a member access
 * (E9305, E9313).
 *
 * ## The API
 *
 *   -- Option and Result --
 *   some(v) / ok(v) / err(e)          the constructors, when the target type is not known
 *   expect(v, message)                the present value, or a failure naming the message
 *   unwrap_or_else(v, thunk)          the present value, or the thunk's value
 *   (an absent value is std::nullopt; `.value()`, `.value_or(x)`, `.has_value()`,
 *    `.error()` are std::optional's and std::expected's own members, which is what the
 *    backend emits for unwrap / unwrapOr / isSome / isNone / isOk / isErr / unwrapErr)
 *
 *   -- operators --
 *   add/sub/mul/div/mod(left, right)  arithmetic, `add` also concatenating two sequences
 *   neg(v) / lnot(v) / truthy(v)      unary minus, logical not, the truth of a condition
 *   eq/ne/lt/le/gt/ge(left, right)    comparison
 *
 *   -- sequences and records --
 *   index(container, key)             bounds-checked read and write (returns a reference)
 *   len(container)                    the number of items
 *   field(value, name)                the member access the backend could not type
 *
 *   -- output, defer and the unsupported paths --
 *   show(value)                       the printable form of a value
 *   print(values...)                  what the stdlib print writes
 *   defer(action)                     the RAII guard a `defer` becomes
 *   fail(message) / no_match()        the failure every helper reports through
 *   throw_value(v)                    a Setu `throw` (E9302)
 *   unsupported(name, args...)        a call the emitter could not map (E9305)
 *
 * ## Errors
 *
 * An accessor on an absent value throws (`std::bad_optional_access`,
 * `std::bad_expected_access`), and every helper of the shim reports through `fail`, which
 * throws `std::runtime_error` with a message prefixed `setu: `. Setu exceptions are mapped to
 * `std::expected` (BACK-008), so a program that never throws has nothing to catch.
 *
 * ## The standard
 *
 * The emitted file is C++20 source, but `std::expected` is a C++23 library feature: libstdc++
 * (GCC 13) and libc++ (Clang 17) only declare it in C++23 mode, so the emitted file is compiled
 * with `-std=c++23`. Nothing in the emitted text needs a C++23 *language* feature.
 *
 * Plan: BACK-008 (C++20 backend), WP-090.
 */

/** The namespace the emitted module lives in. */
export const CPP_NAMESPACE = "setu";

/** The namespace the runtime shim lives in: a sibling of `CPP_NAMESPACE`, so a Setu declaration
 *  can never collide with a helper. */
export const CPP_RUNTIME_NAMESPACE = "setu_rt";

/** The standard headers the shim and the emitted module need, in the order the emitter writes
 *  them. Every one of them is used by the shim or by the emitted declarations. */
export const CPP_RUNTIME_HEADERS: readonly string[] = [
  "cstddef",
  "cstdint",
  "deque",
  "expected",
  "functional",
  "iostream",
  "map",
  "optional",
  "set",
  "sstream",
  "stdexcept",
  "string",
  "tuple",
  "type_traits",
  "utility",
  "variant",
  "vector",
];

/** The standard headers the concurrency block of the shim needs (WP-5.1.4), in the order the
 *  emitter writes them. They are a separate list from `CPP_RUNTIME_HEADERS`, and the emitter adds
 *  them — merged with the base list and sorted — only when the module uses a std.sync construct,
 *  so a module that uses none emits exactly the include block WP-090 emitted. */
export const CPP_CONCURRENCY_HEADERS: readonly string[] = [
  "chrono",
  "condition_variable",
  "mutex",
  "thread",
];

/** The standard header the atomics block of the shim needs (WP-5.4.3). It is a separate list from
 *  `CPP_RUNTIME_HEADERS`, and the emitter adds it — merged with the base list and sorted — only
 *  when the module uses an atomic, so a module that uses none emits exactly the include block
 *  WP-090 emitted. */
export const CPP_ATOMICS_HEADERS: readonly string[] = ["atomic"];

/** The runtime shim, as C++ source. Emitted verbatim (one line per array entry) after the
 *  include block of the emitted file when the emitter runs with `runtime: "inline"`. */
export const CPP_RUNTIME_SOURCE: string = `// ---- Setu runtime shim (src/backend/cpp/runtime.ts) ----

// The erased value: what the backend uses where the source leaves a type to inference, and the
// value a helper returns when the backend could not map a call or a member access.
using Value = std::variant<std::monostate, bool, std::int64_t, double, std::string>;

template <class T>
struct is_variant : std::false_type {};

template <class... Ts>
struct is_variant<std::variant<Ts...>> : std::true_type {};

template <class T>
std::string show(const T& value);

// show: the Setu printable form of a value.
template <class T>
std::string show(const T& value) {
  if constexpr (requires { value.setu_show(); }) {
    return value.setu_show();
  } else if constexpr (std::is_same_v<T, bool>) {
    return value ? "true" : "false";
  } else if constexpr (std::is_same_v<T, char>) {
    return std::string(1, value);
  } else if constexpr (std::is_same_v<T, std::monostate>) {
    return "unit";
  } else if constexpr (std::is_same_v<T, std::string>) {
    return value;
  } else if constexpr (std::is_integral_v<T>) {
    return std::to_string(value);
  } else if constexpr (std::is_floating_point_v<T>) {
    std::ostringstream out;
    out << value;
    return out.str();
  } else if constexpr (requires { value.has_value(); value.error(); }) {
    return value.has_value() ? ("Ok(" + show(*value) + ")") : ("Err(" + show(value.error()) + ")");
  } else if constexpr (requires { value.has_value(); }) {
    return value.has_value() ? ("Some(" + show(*value) + ")") : std::string("None");
  } else if constexpr (is_variant<T>::value) {
    return std::visit([](const auto& inner) { return show(inner); }, value);
  } else if constexpr (requires { typename T::key_type; typename T::mapped_type; }) {
    std::string out = "{";
    bool first = true;
    for (const auto& entry : value) {
      if (!first) out += ", ";
      first = false;
      out += show(entry.first) + ": " + show(entry.second);
    }
    return out + "}";
  } else if constexpr (requires { value.begin(); value.end(); value.size(); }) {
    std::string out = "[";
    bool first = true;
    for (const auto& item : value) {
      if (!first) out += ", ";
      first = false;
      out += show(item);
    }
    return out + "]";
  } else {
    return "<value>";
  }
}

// print: what the stdlib print writes -- the printable form of each value, one line.
inline void print() { std::cout << "\\n"; }

template <class T, class... Rest>
void print(const T& first, const Rest&... rest) {
  std::cout << show(first);
  ((std::cout << " " << show(rest)), ...);
  std::cout << "\\n";
}

// ---- failures ----

[[noreturn]] inline void fail(const std::string& message) {
  throw std::runtime_error("setu: " + message);
}

[[noreturn]] inline void no_match() { fail("match: no arm matched"); }

template <class T>
[[noreturn]] void throw_value(const T& value) {
  fail("uncaught exception: " + show(value));
}

template <class... Args>
[[noreturn]] Value unsupported(const char* name, const Args&...) {
  throw std::runtime_error(std::string("setu: no C++ form for '") + name + "'");
}

template <class T>
Value field(const T&, const char* name) {
  throw std::runtime_error(std::string("setu: no field '") + name + "'");
}

// ---- Option and Result ----

template <class T>
std::optional<std::decay_t<T>> some(T&& value) {
  return std::optional<std::decay_t<T>>(std::forward<T>(value));
}

template <class T, class E = std::string>
std::expected<T, E> ok(T value) {
  return std::expected<T, E>(std::move(value));
}

template <class E, class T = std::monostate>
std::expected<T, E> err(E error) {
  return std::expected<T, E>(std::unexpected(std::move(error)));
}

template <class T>
auto expect(const T& value, const std::string& message) {
  if (!value.has_value()) fail(message);
  return *value;
}

template <class T, class F>
auto unwrap_or_else(const T& value, F fallback) {
  return value.has_value() ? *value : fallback();
}

// ---- operators ----

template <class A, class B>
bool eq(const A& left, const B& right) {
  return left == right;
}

template <class A, class B>
bool ne(const A& left, const B& right) {
  return !(left == right);
}

template <class A, class B>
bool lt(const A& left, const B& right) {
  return left < right;
}

template <class A, class B>
bool le(const A& left, const B& right) {
  return left <= right;
}

template <class A, class B>
bool gt(const A& left, const B& right) {
  return left > right;
}

template <class A, class B>
bool ge(const A& left, const B& right) {
  return left >= right;
}

template <class T>
bool truthy(const T& value) {
  if constexpr (std::is_same_v<T, bool>) {
    return value;
  } else if constexpr (std::is_arithmetic_v<T>) {
    return value != 0;
  } else if constexpr (requires { value.has_value(); }) {
    return value.has_value();
  } else if constexpr (requires { value.empty(); }) {
    return !value.empty();
  } else {
    return true;
  }
}

// add: arithmetic addition, or the concatenation of two sequences.
template <class A, class B>
auto add(const A& left, const B& right) {
  if constexpr (requires { left + right; }) {
    return left + right;
  } else {
    auto out = left;
    out.insert(out.end(), right.begin(), right.end());
    return out;
  }
}

template <class A, class B>
auto sub(const A& left, const B& right) {
  return left - right;
}

template <class A, class B>
auto mul(const A& left, const B& right) {
  return left * right;
}

template <class A, class B>
auto div(const A& left, const B& right) {
  return left / right;
}

template <class A, class B>
auto mod(const A& left, const B& right) {
  return left % right;
}

template <class A>
auto neg(const A& value) {
  return -value;
}

template <class A>
bool lnot(const A& value) {
  return !truthy(value);
}

// ---- sequences and records ----

template <class C, class I>
decltype(auto) index(C& container, const I& key) {
  if constexpr (requires { container.at(key); }) {
    return container.at(key);
  } else {
    return container[key];
  }
}

template <class C, class I>
decltype(auto) index(const C& container, const I& key) {
  if constexpr (requires { container.at(key); }) {
    return container.at(key);
  } else {
    return container[key];
  }
}

template <class C>
std::size_t len(const C& container) {
  return container.size();
}

// ---- defer: the RAII guard a Setu \`defer\` becomes ----

class Defer {
 public:
  explicit Defer(std::function<void()> action) : action_(std::move(action)) {}
  Defer(Defer&& other) noexcept : action_(std::move(other.action_)), active_(other.active_) {
    other.active_ = false;
  }
  Defer(const Defer&) = delete;
  Defer& operator=(const Defer&) = delete;
  ~Defer() {
    if (active_ && action_) action_();
  }

 private:
  std::function<void()> action_;
  bool active_ = true;
};

template <class F>
Defer defer(F action) {
  return Defer(std::function<void()>(std::move(action)));
}

// ---- end of the Setu runtime shim ----`;

/** The concurrency helpers of the shim (WP-5.1.4), as C++ source: the std.sync mapping of
 *  `src/backend/cpp/concurrency.ts` reaches for these. They are a separate piece of source
 *  because a module that uses no std.sync construct must emit exactly the WP-090 text, headers
 *  included: the emitter splices this block in — and adds `CPP_CONCURRENCY_HEADERS` — only when
 *  `runtimeLines({ concurrency: true })` is asked for it, which it is when the module uses one of
 *  those constructs (`cppUsesSync`).
 *
 *  Every state member is `mutable`, because the emitter writes a Setu `let` as a `const` binding
 *  and a mutex, a channel or a thread handle must still be usable through it. */
export const CPP_CONCURRENCY_SOURCE: string = `// ---- Setu concurrency helpers (WP-5.1.4) ----

// Mutex: the std::mutex and the value it guards. The mutex and the value are mutable, so a
// binding the emitter writes \`const\` (a Setu \`let\`) can still take the lock.
template <class T>
class Mutex {
 public:
  explicit Mutex(T value) : value_(std::move(value)) {}

  T value() const {
    std::lock_guard<std::mutex> guard(mutex_);
    return value_;
  }

  template <class F>
  T with(F body) const {
    std::lock_guard<std::mutex> guard(mutex_);
    value_ = body(value_);
    return value_;
  }

 private:
  mutable std::mutex mutex_;
  mutable T value_;
};

template <class T>
Mutex<T> mutex_new(T value) {
  return Mutex<T>(std::move(value));
}

// Thread: a std::thread whose join is a const member (a Setu \`let\` is a const binding) and
// whose destructor detaches a thread that was never joined, rather than terminating the program.
class Thread {
 public:
  explicit Thread(std::thread handle) : handle_(std::move(handle)) {}
  Thread(Thread&&) = default;
  Thread(const Thread&) = delete;
  Thread& operator=(Thread&&) = default;
  Thread& operator=(const Thread&) = delete;

  void join() const {
    if (handle_.joinable()) handle_.join();
  }

  ~Thread() {
    if (handle_.joinable()) handle_.detach();
  }

 private:
  mutable std::thread handle_;
};

template <class F>
Thread thread_spawn(F body) {
  return Thread(std::thread(body));
}

// Channel: a bounded queue over std::mutex and std::condition_variable. A send blocks while the
// queue is full and a receive blocks while it is empty; a close wakes every waiter, after which a
// send fails and a receive of the drained queue yields the element type's default value.
//
// Capacity 0 is the unbuffered rendezvous channel — the same form the Rust target maps to
// sync_channel(0): the queue holds nothing, a send parks its value in the handoff slot and waits
// until a receiver takes it, and a receive waits for a sender to offer one. A single send and a
// single receive on capacity 0 therefore complete together, never one before the other.
template <class T>
class Channel {
 public:
  explicit Channel(std::size_t capacity) : capacity_(capacity) {}

  void send(T value) const {
    std::unique_lock<std::mutex> lock(mutex_);
    if (capacity_ == 0) {
      // The rendezvous: wait for the handoff slot to be free, offer the value, then wait for a
      // receiver to take it. notify_all, because every sender parked on the slot must look at it.
      not_full_.wait(lock, [this] { return closed_ || !handoff_.has_value(); });
      if (closed_) fail("channel.send: the channel is closed");
      handoff_ = std::move(value);
      not_empty_.notify_all();
      not_full_.wait(lock, [this] { return closed_ || !handoff_.has_value(); });
      if (handoff_.has_value()) fail("channel.send: the channel is closed");
      return;
    }
    not_full_.wait(lock, [this] { return closed_ || queue_.size() < capacity_; });
    if (closed_) fail("channel.send: the channel is closed");
    queue_.push_back(std::move(value));
    not_empty_.notify_one();
  }

  T recv() const {
    std::unique_lock<std::mutex> lock(mutex_);
    if (capacity_ == 0) {
      // Take the value a sender parked in the handoff slot, and wake the senders waiting on it.
      not_empty_.wait(lock, [this] { return closed_ || handoff_.has_value(); });
      if (!handoff_.has_value()) return T{};
      T value = std::move(*handoff_);
      handoff_.reset();
      not_full_.notify_all();
      return value;
    }
    not_empty_.wait(lock, [this] { return closed_ || !queue_.empty(); });
    if (queue_.empty()) return T{};
    T value = std::move(queue_.front());
    queue_.pop_front();
    not_full_.notify_one();
    return value;
  }

  void close() const {
    std::lock_guard<std::mutex> guard(mutex_);
    closed_ = true;
    not_empty_.notify_all();
    not_full_.notify_all();
  }

 private:
  mutable std::mutex mutex_;
  mutable std::condition_variable not_full_;
  mutable std::condition_variable not_empty_;
  mutable std::deque<T> queue_;
  std::size_t capacity_;
  mutable bool closed_ = false;
  // The value a send parks while it waits for a receiver: used only when capacity_ is 0.
  mutable std::optional<T> handoff_;
};

template <class T>
Channel<T> channel_new(std::size_t capacity) {
  return Channel<T>(capacity);
}

// ---- end of the Setu concurrency helpers ----`;

/** The atomic helpers of the shim (WP-5.4.3), as C++ source: the `atomic[T]` / `memory_order`
 *  mapping of `src/backend/cpp/atomic.ts` reaches for these. They are a separate piece of source
 *  because a module that uses no atomic must emit exactly the WP-090 text, headers included: the
 *  emitter splices this block in — and adds `CPP_ATOMICS_HEADERS` — only when
 *  `runtimeLines({ atomics: true })` is asked for it, which it is when the module uses an atomic
 *  (`cppUsesAtomics`).
 *
 *  The handle is the standard library's own `std::atomic<T>`, not a shim class: the brief asks
 *  for `std::atomic`. The helpers are overloaded on the two element types the reference names,
 *  `std::int64_t` and `bool`, so `atomic[int]` and `atomic[bool]` both read and store the element
 *  the source wrote. */
export const CPP_ATOMICS_SOURCE: string = `// ---- Setu atomic helpers (WP-5.4.3) ----

// The atomic itself is std::atomic<T>: the standard library's own, so the ordering and the
// operation are the ones C++20 defines. atomic_new builds one; the returned prvalue is
// constructed in place (guaranteed copy elision), because std::atomic is neither copyable nor
// movable.
template <class T>
std::atomic<T> atomic_new(T value) {
  return std::atomic<T>(value);
}

// c.load(order): the value, read with the std::memory_order the source named.
inline std::int64_t atomic_load(const std::atomic<std::int64_t>& atomic, std::memory_order order) {
  return atomic.load(order);
}

inline bool atomic_load(const std::atomic<bool>& atomic, std::memory_order order) {
  return atomic.load(order);
}

// c.store(v, order): store with the std::memory_order the source named. void is the target's
// unit, so store() -> unit is a statement.
inline void atomic_store(std::atomic<std::int64_t>& atomic, std::int64_t value, std::memory_order order) {
  atomic.store(value, order);
}

inline void atomic_store(std::atomic<bool>& atomic, bool value, std::memory_order order) {
  atomic.store(value, order);
}

// c.fetch_add(n, order): the old value, as std::atomic::fetch_add returns it. There is no
// overload for std::atomic<bool>: the standard library has no fetch_add on one, and the emitter
// reports that call E9302 instead of emitting it.
inline std::int64_t atomic_fetch_add(std::atomic<std::int64_t>& atomic, std::int64_t value, std::memory_order order) {
  return atomic.fetch_add(value, order);
}

// ---- end of the Setu atomic helpers ----`;

/** The runtime shim as one text for a `runtime: "none"` caller that compiles it as the
 *  `setu_rt` namespace before the module. With `concurrency: true` the std.sync helpers
 *  (`CPP_CONCURRENCY_SOURCE`) are appended after the base shim — the text an emitted std.sync
 *  module calls into, and the one `CPP_RUNTIME_SOURCE` alone does not carry (WP-5.1.4). */
export function cppRuntimeSource(options: CppRuntimeOptions = {}): string {
  return runtimeLines(options).join("\n");
}

/** What `runtimeLines` may add to the shim. */
export interface CppRuntimeOptions {
  /** True to splice the concurrency helpers (`CPP_CONCURRENCY_SOURCE`) into the shim. The emitter
   *  asks for them only when the module uses a std.sync construct (WP-5.1.4), so a module that
   *  does not emits exactly the shim it emitted before. */
  readonly concurrency?: boolean;
  /** True to splice the atomic helpers (`CPP_ATOMICS_SOURCE`) into the shim. The emitter asks for
   *  them only when the module uses an atomic (WP-5.4.3), so a module that uses none emits exactly
   *  the shim it emitted before. */
  readonly atomics?: boolean;
}

/** The runtime shim as the lines the emitter writes, one per array entry. With `concurrency: true`
 *  the concurrency helpers are appended after the base shim, and with `atomics: true` the atomic
 *  helpers after those, each separated by one blank line. */
export function runtimeLines(options: CppRuntimeOptions = {}): string[] {
  const lines = CPP_RUNTIME_SOURCE.split("\n");
  if (options.concurrency === true) lines.push("", ...CPP_CONCURRENCY_SOURCE.split("\n"));
  if (options.atomics === true) lines.push("", ...CPP_ATOMICS_SOURCE.split("\n"));
  return lines;
}
