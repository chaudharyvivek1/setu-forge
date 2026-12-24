# Diagnostic catalogue: 320 codes

**Folder:** `02-compiler/diagnostics` | **Documents:** 320

| Document | Title | Summary |
|---|---|---|
| [E1001 - Unterminated string literal](E1001.md) | E1001 - Unterminated string literal | The lexer reached the end of the line before the closing quote. |
| [E1002 - Unterminated block comment](E1002.md) | E1002 - Unterminated block comment | A /* was opened and no */ was found before the end of the file. |
| [E1003 - Invalid escape sequence](E1003.md) | E1003 - Invalid escape sequence | A backslash in a string is followed by a character with no defined escape. |
| [E1004 - Invalid numeric literal](E1004.md) | E1004 - Invalid numeric literal | The digits after the prefix are not valid for the base. |
| [E1005 - Integer literal out of range](E1005.md) | E1005 - Integer literal out of range | The literal does not fit a signed 64-bit integer. |
| [E1006 - Invalid hex digit](E1006.md) | E1006 - Invalid hex digit | A 0x literal contains a character outside 0-9a-fA-F. |
| [E1007 - Invalid binary digit](E1007.md) | E1007 - Invalid binary digit | A 0b literal contains a digit other than 0 or 1. |
| [E1008 - Invalid octal digit](E1008.md) | E1008 - Invalid octal digit | A 0o literal contains a digit 8 or 9. |
| [E1009 - Empty character literal](E1009.md) | E1009 - Empty character literal | A single-quoted literal has nothing between the quotes. |
| [E1010 - Character literal too long](E1010.md) | E1010 - Character literal too long | A single-quoted literal holds more than one character. |
| [E1011 - Invalid unicode escape](E1011.md) | E1011 - Invalid unicode escape | A \u{...} escape has no valid code point. |
| [E1012 - Unterminated raw string](E1012.md) | E1012 - Unterminated raw string | A raw string ran past its closing delimiter. |
| [E1013 - Invalid string interpolation brace](E1013.md) | E1013 - Invalid string interpolation brace | A { in a template string has no matching } or the expression is empty. |
| [E1014 - Unexpected character](E1014.md) | E1014 - Unexpected character | A character appears that cannot start any token. |
| [E1015 - Tab in a multi-line string indent](E1015.md) | E1015 - Tab in a multi-line string indent | A triple-quoted string has mixed tabs and spaces in its common indent. |
| [E1016 - Invalid identifier start](E1016.md) | E1016 - Invalid identifier start | An identifier begins with a digit or a symbol. |
| [E1017 - Identifier contains an invalid character](E1017.md) | E1017 - Identifier contains an invalid character | An identifier contains a hyphen or another non-identifier character. |
| [E1018 - Unterminated template expression](E1018.md) | E1018 - Unterminated template expression | The expression inside { } in a string was not closed. |
| [E1019 - Invalid float exponent](E1019.md) | E1019 - Invalid float exponent | The exponent after e is missing its digits. |
| [E1020 - Float literal out of range](E1020.md) | E1020 - Float literal out of range | The literal is larger than the maximum finite double. |
| [E1021 - Invalid suffix on numeric literal](E1021.md) | E1021 - Invalid suffix on numeric literal | A letter follows a numeric literal that is not a known suffix. |
| [E1022 - Line continuation not allowed here](E1022.md) | E1022 - Line continuation not allowed here | A backslash line continuation appears where newlines are not significant. |
| [E1023 - Nested block comment is not supported](E1023.md) | E1023 - Nested block comment is not supported | A /* appears inside a block comment. |
| [E1024 - Byte order mark after the first byte](E1024.md) | E1024 - Byte order mark after the first byte | A BOM appears in the middle of the file. |
| [E1025 - Non-UTF-8 byte in source](E1025.md) | E1025 - Non-UTF-8 byte in source | The file contains a byte sequence that is not valid UTF-8. |
| [E1026 - Carriage-return-only line ending](E1026.md) | E1026 - Carriage-return-only line ending | The file uses old Mac line endings (CR only). |
| [E1027 - Byte literal has an invalid escape](E1027.md) | E1027 - Byte literal has an invalid escape | A b"..." literal contains an escape that is not a byte escape. |
| [E1028 - Shebang line not first line](E1028.md) | E1028 - Shebang line not first line | A #! line appears after the first line of the file. |
| [E1029 - Unknown escape in raw string](E1029.md) | E1029 - Unknown escape in raw string | A raw string ends with an odd number of backslashes. |
| [E1030 - Comment delimiter inside a doc comment](E1030.md) | E1030 - Comment delimiter inside a doc comment | A doc comment contains a stray /* or */. |
| [E2001 - Unexpected token](E2001.md) | E2001 - Unexpected token | The parser found a token that cannot appear at this point. |
| [E2002 - Expected token](E2002.md) | E2002 - Expected token | A specific token (a brace, a colon, a comma) is missing. |
| [E2003 - Unclosed delimiter](E2003.md) | E2003 - Unclosed delimiter | An opening bracket has no matching closing bracket. |
| [E2004 - Missing closing brace](E2004.md) | E2004 - Missing closing brace | A block was opened with { and the file ended first. |
| [E2005 - Missing else in an if-expression](E2005.md) | E2005 - Missing else in an if-expression | An if used as a value has no else branch. |
| [E2006 - Missing return type on a function](E2006.md) | E2006 - Missing return type on a function | A function declaration has no -> type. |
| [E2007 - Missing parameter type](E2007.md) | E2007 - Missing parameter type | A function parameter has no type annotation. |
| [E2008 - Duplicate parameter name](E2008.md) | E2008 - Duplicate parameter name | Two parameters of one function share a name. |
| [E2009 - Expected pattern in match arm](E2009.md) | E2009 - Expected pattern in match arm | A match arm does not start with a pattern. |
| [E2010 - Match arm is missing =>](E2010.md) | E2010 - Match arm is missing => | A match arm has a pattern but no => before the body. |
| [E2011 - Empty match is not allowed](E2011.md) | E2011 - Empty match is not allowed | A match has no arms. |
| [E2012 - Expected block](E2012.md) | E2012 - Expected block | A construct that needs { } was followed by an expression instead. |
| [E2013 - break outside a loop](E2013.md) | E2013 - break outside a loop | break appears where no loop encloses it. |
| [E2014 - continue outside a loop](E2014.md) | E2014 - continue outside a loop | continue appears where no loop encloses it. |
| [E2015 - return outside a function](E2015.md) | E2015 - return outside a function | return appears at module level or inside an agent field. |
| [E2016 - await outside an async context](E2016.md) | E2016 - await outside an async context | await appears in a function that is not async. |
| [E2017 - yield outside a generator](E2017.md) | E2017 - yield outside a generator | yield appears in a function with no Iterator return type. |
| [E2018 - defer in a constant context](E2018.md) | E2018 - defer in a constant context | defer appears inside a const or comptime expression. |
| [E2019 - Attribute must precede a declaration](E2019.md) | E2019 - Attribute must precede a declaration | An @attribute appears after an expression or at the end of a block. |
| [E2020 - Attribute target is not a declaration](E2020.md) | E2020 - Attribute target is not a declaration | An attribute is attached to a statement that cannot carry one. |
| [E2021 - Invalid generic parameter list](E2021.md) | E2021 - Invalid generic parameter list | The [ ] after a name does not contain a valid parameter list. |
| [E2022 - Expected type after a colon](E2022.md) | E2022 - Expected type after a colon | A : is followed by something that is not a type. |
| [E2023 - Expected expression after operator](E2023.md) | E2023 - Expected expression after operator | A binary operator has no right-hand operand. |
| [E2024 - Double comma in an argument list](E2024.md) | E2024 - Double comma in an argument list | Two commas appear with nothing between them. |
| [E2025 - Assignment target is not a place](E2025.md) | E2025 - Assignment target is not a place | The left side of = is an expression that cannot be assigned. |
| [E2026 - Invalid let pattern](E2026.md) | E2026 - Invalid let pattern | The pattern after let cannot bind. |
| [E2027 - mut in a pattern is not allowed](E2027.md) | E2027 - mut in a pattern is not allowed | A pattern contains mut. |
| [E2028 - Expected module name](E2028.md) | E2028 - Expected module name | The module declaration has no name or an invalid one. |
| [E2029 - Module name does not match path](E2029.md) | E2029 - Module name does not match path | The declared module name differs from the file path. |
| [E2030 - Import must name at least one item](E2030.md) | E2030 - Import must name at least one item | An import has an empty item list. |
| [E2031 - Wildcard import is not allowed](E2031.md) | E2031 - Wildcard import is not allowed | An import uses *. |
| [E2032 - Duplicate import of the same name](E2032.md) | E2032 - Duplicate import of the same name | Two imports bind the same name in one scope. |
| [E2033 - Unknown effect name](E2033.md) | E2033 - Unknown effect name | An effect name in an effect list or handle block is not declared. |
| [E2034 - Empty effect list](E2034.md) | E2034 - Empty effect list | An effect [...] list is empty. |
| [E2035 - else without if](E2035.md) | E2035 - else without if | An else block has no matching if. |
| [E2036 - catch without try](E2036.md) | E2036 - catch without try | A catch clause has no try block. |
| [E2037 - Two else blocks for one if](E2037.md) | E2037 - Two else blocks for one if | An if has two else branches. |
| [E2038 - select arm type mismatch](E2038.md) | E2038 - select arm type mismatch | The arms of a select return different types. |
| [E2039 - select needs at least one arm](E2039.md) | E2039 - select needs at least one arm | A select block is empty. |
| [E2040 - Item not allowed in an agent body](E2040.md) | E2040 - Item not allowed in an agent body | An agent block contains a struct or an import. |
| [E3001 - Unresolved name](E3001.md) | E3001 - Unresolved name | No declaration in scope has this name. |
| [E3002 - Ambiguous name](E3002.md) | E3002 - Ambiguous name | Two imports bring the same name into scope. |
| [E3003 - Duplicate declaration](E3003.md) | E3003 - Duplicate declaration | Two items in one scope have the same name. |
| [E3004 - Private item imported](E3004.md) | E3004 - Private item imported | The imported item is not public. |
| [E3005 - Unknown module](E3005.md) | E3005 - Unknown module | The import path does not resolve to a module in the package or a dependency. |
| [E3006 - Unknown import item](E3006.md) | E3006 - Unknown import item | The module exists but has no such public item. |
| [E3007 - Module import cycle](E3007.md) | E3007 - Module import cycle | Two or more modules import each other. |
| [E3008 - Type is not in scope](E3008.md) | E3008 - Type is not in scope | A type name used in a signature is not imported. |
| [E3009 - Unknown trait](E3009.md) | E3009 - Unknown trait | A bound names a trait that does not exist. |
| [E3010 - Trait not implemented for type](E3010.md) | E3010 - Trait not implemented for type | A bound is required but the type has no impl. |
| [E3011 - Missing required method for trait](E3011.md) | E3011 - Missing required method for trait | An impl block does not implement a method the trait requires. |
| [E3012 - Extra method in an impl block](E3012.md) | E3012 - Extra method in an impl block | The impl block defines a method the trait does not declare. |
| [E3013 - Duplicate field in struct](E3013.md) | E3013 - Duplicate field in struct | Two fields of one struct share a name. |
| [E3014 - Unknown field](E3014.md) | E3014 - Unknown field | A field name does not exist on the type. |
| [E3015 - Duplicate enum case](E3015.md) | E3015 - Duplicate enum case | Two cases of one enum share a name. |
| [E3016 - Duplicate generic parameter](E3016.md) | E3016 - Duplicate generic parameter | A type parameter list repeats a name. |
| [E3017 - Unknown type parameter](E3017.md) | E3017 - Unknown type parameter | A type name in a signature is not declared as a parameter. |
| [E3018 - self used outside an impl block](E3018.md) | E3018 - self used outside an impl block | self appears in a free function. |
| [E3019 - Shadowing with a different type](E3019.md) | E3019 - Shadowing with a different type | An inner binding hides an outer one and has a different type. |
| [E3020 - Label not found](E3020.md) | E3020 - Label not found | break or continue names a label that is not in scope. |
| [E3021 - Duplicate label](E3021.md) | E3021 - Duplicate label | Two loops in one block share a label. |
| [E3022 - Recursive type alias](E3022.md) | E3022 - Recursive type alias | A type alias refers to itself directly. |
| [E3023 - Recursive struct without indirection](E3023.md) | E3023 - Recursive struct without indirection | A struct contains itself by value. |
| [E3024 - Unknown attribute](E3024.md) | E3024 - Unknown attribute | An attribute name is not registered. |
| [E3025 - Attribute applied to the wrong item](E3025.md) | E3025 - Attribute applied to the wrong item | An attribute is used on an item it does not support. |
| [E4001 - Type mismatch in let binding](E4001.md) | E4001 - Type mismatch in let binding | The initialiser type differs from the annotation. |
| [E4002 - Type mismatch in assignment](E4002.md) | E4002 - Type mismatch in assignment | The value type differs from the binding type. |
| [E4003 - Type mismatch in return](E4003.md) | E4003 - Type mismatch in return | The returned expression does not match the declared return type. |
| [E4004 - Type mismatch in argument](E4004.md) | E4004 - Type mismatch in argument | An argument does not match the parameter type. |
| [E4005 - Wrong number of arguments](E4005.md) | E4005 - Wrong number of arguments | The call has fewer or more arguments than the function takes. |
| [E4006 - Missing field in struct literal](E4006.md) | E4006 - Missing field in struct literal | A struct literal omits a field that has no default. |
| [E4007 - Unknown field in struct literal](E4007.md) | E4007 - Unknown field in struct literal | A struct literal names a field the struct does not have. |
| [E4008 - Wrong type for field](E4008.md) | E4008 - Wrong type for field | A field value does not match the field type. |
| [E4009 - Unknown method](E4009.md) | E4009 - Unknown method | The receiver type has no such method. |
| [E4010 - Wrong number of type arguments](E4010.md) | E4010 - Wrong number of type arguments | A generic type is used with the wrong number of type arguments. |
| [E4011 - Type argument does not satisfy bound](E4011.md) | E4011 - Type argument does not satisfy bound | A type argument does not implement the required trait. |
| [E4012 - Cannot infer type](E4012.md) | E4012 - Cannot infer type | The type of a binding cannot be inferred from its use. |
| [E4013 - Condition is not bool](E4013.md) | E4013 - Condition is not bool | An if or while condition has a non-boolean type. |
| [E4014 - Cannot index this type](E4014.md) | E4014 - Cannot index this type | The value does not support [ ]. |
| [E4015 - Index type mismatch](E4015.md) | E4015 - Index type mismatch | The index expression has the wrong type for the container. |
| [E4016 - Operator not defined for these types](E4016.md) | E4016 - Operator not defined for these types | No operator impl exists for the operand types. |
| [E4017 - No common type for branches](E4017.md) | E4017 - No common type for branches | The branches of an if or match have different types. |
| [E4018 - Cannot call a non-function](E4018.md) | E4018 - Cannot call a non-function | The callee is not a function or a value with a call operator. |
| [E4019 - Field access on a non-struct](E4019.md) | E4019 - Field access on a non-struct | The value before  |
| [E4020 - Cannot narrow this type](E4020.md) | E4020 - Cannot narrow this type | An is-check is applied to a type that has only one member. |
| [E4021 - Cannot unwrap a non-optional](E4021.md) | E4021 - Cannot unwrap a non-optional | The value is not T?, so there is nothing to unwrap. |
| [E4022 - ? used in a function that does not return Result](E4022.md) | E4022 - ? used in a function that does not return Result | The ? operator needs a Result or Option return type. |
| [E4023 - Error type mismatch in ?](E4023.md) | E4023 - Error type mismatch in ? | The error type does not convert to the function's error type. |
| [E4024 - Recursive generic instantiation](E4024.md) | E4024 - Recursive generic instantiation | A generic type instantiates itself with no progress. |
| [E4025 - Value is moved and cannot be used](E4025.md) | E4025 - Value is moved and cannot be used | The value was moved into another binding or a call. |
| [E4026 - Cannot mutate an immutable binding](E4026.md) | E4026 - Cannot mutate an immutable binding | A mutating operation targets a let binding without mut. |
| [E4027 - Cannot take a mutable borrow twice](E4027.md) | E4027 - Cannot take a mutable borrow twice | Two live mutable borrows of the same value exist. |
| [E4028 - Trait object requires a sized type](E4028.md) | E4028 - Trait object requires a sized type | A dyn Trait is used where a sized type is required. |
| [E4029 - Numeric literal overflows the target type](E4029.md) | E4029 - Numeric literal overflows the target type | The literal does not fit the annotated type. |
| [E4030 - String is not iterable as characters here](E4030.md) | E4030 - String is not iterable as characters here | A for loop over a string is not allowed. |
| [E5001 - Undeclared effect used](E5001.md) | E5001 - Undeclared effect used | A function calls an effectful operation it does not declare. |
| [E5002 - Effect in a pure function](E5002.md) | E5002 - Effect in a pure function | A pure function performs an effect. |
| [E5003 - Unknown effect in the handler](E5003.md) | E5003 - Unknown effect in the handler | A handle block names an effect that is not declared. |
| [E5004 - Handler for an effect that is not used](E5004.md) | E5004 - Handler for an effect that is not used | A handle block installs a handler no call uses. |
| [E5005 - Capability not declared in the manifest](E5005.md) | E5005 - Capability not declared in the manifest | The code needs an effect the manifest capabilities do not allow. |
| [E5006 - Capability is too broad](E5006.md) | E5006 - Capability is too broad | A capability grants more than the code uses. |
| [E5007 - Trait method effect set mismatch](E5007.md) | E5007 - Trait method effect set mismatch | An impl declares different effects from the trait method. |
| [E5008 - pure function calls an impure function](E5008.md) | E5008 - pure function calls an impure function | A call inside a pure function is not pure. |
| [E5009 - Effectful expression in a const](E5009.md) | E5009 - Effectful expression in a const | A const initialiser calls an effectful function. |
| [E5010 - Effectful expression in a contract](E5010.md) | E5010 - Effectful expression in a contract | A requires or ensures clause calls an effectful function. |
| [E5011 - Async function called without await](E5011.md) | E5011 - Async function called without await | The call returns a future that is never awaited. |
| [E5012 - await on a non-future value](E5012.md) | E5012 - await on a non-future value | The expression after await is not a future. |
| [E5013 - Spawn captures an effectful closure without declaring it](E5013.md) | E5013 - Spawn captures an effectful closure without declaring it | The spawned closure performs an effect the function does not declare. |
| [E5014 - Handler shadows an outer handler of the same effect](E5014.md) | E5014 - Handler shadows an outer handler of the same effect | Two nested handle blocks install the same effect. |
| [E5015 - Effect operation called with the wrong arity](E5015.md) | E5015 - Effect operation called with the wrong arity | The call has the wrong number of arguments for the operation. |
| [E5016 - Effect operation type mismatch](E5016.md) | E5016 - Effect operation type mismatch | An argument or the result type does not match the declaration. |
| [E5017 - Network effect not available on this target](E5017.md) | E5017 - Network effect not available on this target | The selected backend has no network capability. |
| [E5018 - Filesystem effect not available on this target](E5018.md) | E5018 - Filesystem effect not available on this target | The selected backend has no filesystem. |
| [E5019 - Time effect not allowed in a pure test](E5019.md) | E5019 - Time effect not allowed in a pure test | A test declared pure reads the clock. |
| [E5020 - Random effect requires a seeded handler in tests](E5020.md) | E5020 - Random effect requires a seeded handler in tests | A test uses random without installing a seeded handler. |
| [E6001 - Borrow outlives its owner](E6001.md) | E6001 - Borrow outlives its owner | A reference is used after the value it points to is dropped. |
| [E6002 - Mutation while borrowed](E6002.md) | E6002 - Mutation while borrowed | A value is mutated while a borrow of it is live. |
| [E6003 - Use after move](E6003.md) | E6003 - Use after move | A value is read after it was moved. |
| [E6004 - Double move of the same value](E6004.md) | E6004 - Double move of the same value | The same value is moved twice. |
| [E6005 - Moving out of a borrowed value](E6005.md) | E6005 - Moving out of a borrowed value | A field is moved out of a value behind a reference. |
| [E6006 - Shared value mutated without a lock](E6006.md) | E6006 - Shared value mutated without a lock | A Shared[T] field is written without a mutex or an atomic. |
| [E6007 - Sending a non-sendable value across a task boundary](E6007.md) | E6007 - Sending a non-sendable value across a task boundary | A spawned task captures a value that is not safe to send. |
| [E6008 - Channel used after close](E6008.md) | E6008 - Channel used after close | A send happens after the channel was closed. |
| [E6009 - Channel type mismatch](E6009.md) | E6009 - Channel type mismatch | The value sent does not match the channel element type. |
| [E6010 - Lock order cycle](E6010.md) | E6010 - Lock order cycle | Two types declare mutex lock orders that form a cycle. |
| [E6011 - Mutex held across an await](E6011.md) | E6011 - Mutex held across an await | A lock is held while the task suspends. |
| [E6012 - Task outlives its task group](E6012.md) | E6012 - Task outlives its task group | A task handle is used after its group has ended. |
| [E6013 - Cancellation token not checked in a long loop](E6013.md) | E6013 - Cancellation token not checked in a long loop | A long loop has no ctx.check() call. |
| [E6014 - Atomic operation on a non-atomic type](E6014.md) | E6014 - Atomic operation on a non-atomic type | An atomic operation targets a type that is not atomic. |
| [E6015 - Data race on a shared field](E6015.md) | E6015 - Data race on a shared field | Two tasks write the same field without synchronisation. |
| [E6016 - Unreachable select arm](E6016.md) | E6016 - Unreachable select arm | An earlier arm always matches, so this one can never run. |
| [E6017 - select with no default may block forever](E6017.md) | E6017 - select with no default may block forever | A select has no timeout and no default arm. |
| [E6018 - spawn in a pure function](E6018.md) | E6018 - spawn in a pure function | A pure function starts a task. |
| [E6019 - Actor state accessed from outside](E6019.md) | E6019 - Actor state accessed from outside | Code reads an actor field directly. |
| [E6020 - Message type not registered for the actor](E6020.md) | E6020 - Message type not registered for the actor | The actor has no handler for this message type. |
| [E6021 - Parallel for writes the same index twice](E6021.md) | E6021 - Parallel for writes the same index twice | Two iterations may write the same element. |
| [E6022 - Parallel for captures a mutable outer binding](E6022.md) | E6022 - Parallel for captures a mutable outer binding | The loop body mutates a binding declared outside the loop. |
| [E6023 - Timeout duration must be a positive constant](E6023.md) | E6023 - Timeout duration must be a positive constant | A timeout is zero, negative or not constant. |
| [E6024 - Cancellation swallowed by an empty catch](E6024.md) | E6024 - Cancellation swallowed by an empty catch | A catch block ignores a cancellation error. |
| [E6025 - Recursive mutex lock](E6025.md) | E6025 - Recursive mutex lock | The same mutex is locked twice on one task. |
| [E7001 - Unknown manifest key](E7001.md) | E7001 - Unknown manifest key | setu.toml contains a key the manifest schema does not define. |
| [E7002 - Manifest version is not semver](E7002.md) | E7002 - Manifest version is not semver | The version field is not MAJOR.MINOR.PATCH. |
| [E7003 - Dependency not found](E7003.md) | E7003 - Dependency not found | A dependency name does not exist in the registry or the workspace. |
| [E7004 - Version conflict between two dependencies](E7004.md) | E7004 - Version conflict between two dependencies | Two dependencies require incompatible versions of one package. |
| [E7005 - Lock file out of date](E7005.md) | E7005 - Lock file out of date | setu.lock does not match the manifest. |
| [E7006 - Target not declared in the manifest](E7006.md) | E7006 - Target not declared in the manifest | The build asks for a target the manifest does not list. |
| [E7007 - Module file missing](E7007.md) | E7007 - Module file missing | An import names a module whose file does not exist. |
| [E7008 - Module file has no module declaration](E7008.md) | E7008 - Module file has no module declaration | A .setu file starts with something other than module. |
| [E7009 - Module path does not match the directory](E7009.md) | E7009 - Module path does not match the directory | The module name and the file location disagree. |
| [E7010 - Duplicate module name](E7010.md) | E7010 - Duplicate module name | Two files declare the same module. |
| [E7011 - Workspace member not found](E7011.md) | E7011 - Workspace member not found | A workspace member path does not exist. |
| [E7012 - Build script failed](E7012.md) | E7012 - Build script failed | build.setu exited with a non-zero status. |
| [E7013 - Build script wrote outside its directory](E7013.md) | E7013 - Build script wrote outside its directory | The build script wrote a file outside the package root. |
| [E7014 - Feature flag unknown](E7014.md) | E7014 - Feature flag unknown | A when feature flag is not declared in the manifest. |
| [E7015 - Conditional branch is dead for every target](E7015.md) | E7015 - Conditional branch is dead for every target | A when branch can never be selected. |
| [E7016 - Prelude item replaced twice](E7016.md) | E7016 - Prelude item replaced twice | Two modules replace the same prelude item. |
| [E7017 - Package name is not a valid identifier](E7017.md) | E7017 - Package name is not a valid identifier | The package name contains a space or a symbol. |
| [E7018 - Circular dependency between packages](E7018.md) | E7018 - Circular dependency between packages | Two packages depend on each other. |
| [E7019 - Target feature not supported by this backend](E7019.md) | E7019 - Target feature not supported by this backend | The code uses a feature the selected backend does not support. |
| [E7020 - Generated source collides with a hand-written file](E7020.md) | E7020 - Generated source collides with a hand-written file | A generated file has the same path as a source file. |
| [E8001 - Unsupported instruction on this target](E8001.md) | E8001 - Unsupported instruction on this target | The backend has no lowering for an IR instruction. |
| [E8002 - Type cannot be represented on this target](E8002.md) | E8002 - Type cannot be represented on this target | A type has no representation in the backend. |
| [E8003 - Integer width overflow on this target](E8003.md) | E8003 - Integer width overflow on this target | The value needs more than the target's integer width. |
| [E8004 - Float precision loss on this target](E8004.md) | E8004 - Float precision loss on this target | The target cannot hold the constant with full precision. |
| [E8005 - No async runtime on this target](E8005.md) | E8005 - No async runtime on this target | The target has no async support. |
| [E8006 - No threads on this target](E8006.md) | E8006 - No threads on this target | The target cannot run threads. |
| [E8007 - Filesystem unavailable on this target](E8007.md) | E8007 - Filesystem unavailable on this target | The target has no filesystem. |
| [E8008 - Network unavailable on this target](E8008.md) | E8008 - Network unavailable on this target | The target has no network stack. |
| [E8009 - Dynamic dispatch not available on this target](E8009.md) | E8009 - Dynamic dispatch not available on this target | The target cannot express a dyn Trait. |
| [E8010 - Reflection unavailable on this target](E8010.md) | E8010 - Reflection unavailable on this target | The target has no runtime reflection. |
| [E8011 - Extern declaration not bound for this target](E8011.md) | E8011 - Extern declaration not bound for this target | An extern function has no binding on this target. |
| [E8012 - Name collision after mangling](E8012.md) | E8012 - Name collision after mangling | Two items get the same mangled name. |
| [E8013 - Module layout cannot express this import](E8013.md) | E8013 - Module layout cannot express this import | The target's module system cannot express the import graph. |
| [E8014 - Runtime shim missing for a used feature](E8014.md) | E8014 - Runtime shim missing for a used feature | A used feature needs a shim the backend does not ship. |
| [E8015 - Source map position has no mapping](E8015.md) | E8015 - Source map position has no mapping | A generated position has no Setu source position. |
| [E8016 - Generated source failed the target parser](E8016.md) | E8016 - Generated source failed the target parser | The emitted code does not parse in the target language. |
| [E8017 - Target version below the minimum supported](E8017.md) | E8017 - Target version below the minimum supported | The configured toolchain is older than the backend supports. |
| [E8018 - Tail call cannot be converted to a loop on this target](E8018.md) | E8018 - Tail call cannot be converted to a loop on this target | The target has no tail calls and the loop conversion failed. |
| [E8019 - Target has no generics; monomorphisation required](E8019.md) | E8019 - Target has no generics; monomorphisation required | The generic could not be monomorphised for this target. |
| [E8020 - Target forbids top-level statements](E8020.md) | E8020 - Target forbids top-level statements | The code has a top-level statement the target cannot express. |
| [E8021 - Target limit: string literal too long](E8021.md) | E8021 - Target limit: string literal too long | A string literal exceeds the target's limit. |
| [E8022 - Target limit: function too large for the inliner](E8022.md) | E8022 - Target limit: function too large for the inliner | The target's inliner refuses the function. |
| [E8023 - Target limit: nesting depth exceeded](E8023.md) | E8023 - Target limit: nesting depth exceeded | The generated code nests deeper than the target allows. |
| [E8024 - Feature requires a runtime flag not set in the manifest](E8024.md) | E8024 - Feature requires a runtime flag not set in the manifest | The code needs a runtime feature that is switched off. |
| [E8025 - SQL backend cannot compile imperative code](E8025.md) | E8025 - SQL backend cannot compile imperative code | The sql backend only accepts query and schema modules. |
| [E8026 - WASM backend cannot compile a dynamic import](E8026.md) | E8026 - WASM backend cannot compile a dynamic import | A dynamic import is not available on wasm. |
| [E8027 - Backend rejected a NaN or Infinity constant](E8027.md) | E8027 - Backend rejected a NaN or Infinity constant | The target cannot express NaN or Infinity in a constant. |
| [E8028 - Backend cannot express an unsigned comparison](E8028.md) | E8028 - Backend cannot express an unsigned comparison | The target lacks unsigned integers of this width. |
| [E8029 - Backend cannot express a recursive type without boxing](E8029.md) | E8029 - Backend cannot express a recursive type without boxing | The type is recursive and the target needs a pointer. |
| [E8030 - Linker could not order two modules](E8030.md) | E8030 - Linker could not order two modules | Two modules form a link-order cycle. |
| [E9001 - Agent declares no tools and no budget](E9001.md) | E9001 - Agent declares no tools and no budget | An agent block has neither tools nor a budget. |
| [E9002 - Tool signature does not match the runtime schema](E9002.md) | E9002 - Tool signature does not match the runtime schema | The tool's parameter types cannot be turned into a JSON schema. |
| [E9003 - Tool is not in the allow-list](E9003.md) | E9003 - Tool is not in the allow-list | The agent uses a tool its policy does not allow. |
| [E9004 - Budget value must be a positive constant](E9004.md) | E9004 - Budget value must be a positive constant | A budget field is zero, negative or not constant. |
| [E9005 - Prompt template has an unused input](E9005.md) | E9005 - Prompt template has an unused input | A prompt declares an input it never interpolates. |
| [E9006 - Prompt input is not displayable](E9006.md) | E9006 - Prompt input is not displayable | A prompt input type cannot be rendered to text. |
| [E9007 - Context pack exceeds its budget at compile time](E9007.md) | E9007 - Context pack exceeds its budget at compile time | The known part of a context pack is larger than its budget. |
| [E9008 - Handoff target is not a declared agent](E9008.md) | E9008 - Handoff target is not a declared agent | A handoff names an agent that does not exist. |
| [E9009 - Handoff payload type mismatch](E9009.md) | E9009 - Handoff payload type mismatch | The payload does not match the target's input type. |
| [E9010 - llm[T] requires a schema-derivable type](E9010.md) | E9010 - llm[T] requires a schema-derivable type | The type argument cannot be turned into a JSON schema. |
| [E9011 - Model name is not in the model registry](E9011.md) | E9011 - Model name is not in the model registry | The model id is unknown to the runtime. |
| [E9012 - Retry policy without a bound](E9012.md) | E9012 - Retry policy without a bound | A retry has no maximum attempt count. |
| [E9013 - Retry repeats an unchanged input](E9013.md) | E9013 - Retry repeats an unchanged input | A retry loop never changes the request. |
| [E9014 - Memory store type is not declared in the manifest](E9014.md) | E9014 - Memory store type is not declared in the manifest | A memory store is used but not declared. |
| [E9015 - Policy denies a tool the agent declares](E9015.md) | E9015 - Policy denies a tool the agent declares | The agent's tool list contradicts its policy. |
| [E9016 - Trace span name is not a constant](E9016.md) | E9016 - Trace span name is not a constant | A span name is computed at runtime. |
| [E9017 - Agent calls a tool with an effect it did not declare](E9017.md) | E9017 - Agent calls a tool with an effect it did not declare | The tool's effect is missing from the agent's effect set. |
| [E9018 - Agent block nested inside a task block](E9018.md) | E9018 - Agent block nested inside a task block | An agent is declared inside a task. |
| [E9019 - Task step does not return the declared type](E9019.md) | E9019 - Task step does not return the declared type | A pipeline step returns a different type from the declared one. |
| [E9020 - Task pipeline has a step that is not callable](E9020.md) | E9020 - Task pipeline has a step that is not callable | A pipeline names a value that is not a function. |
| [E9021 - Compile-time budget estimate exceeds the cap](E9021.md) | E9021 - Compile-time budget estimate exceeds the cap | The static estimate of a task's token cost is above its budget. |
| [E9022 - Two agents declare the same id](E9022.md) | E9022 - Two agents declare the same id | Two agent blocks share an id. |
| [E9023 - Agent result type is not serialisable](E9023.md) | E9023 - Agent result type is not serialisable | The result type of a task cannot be serialised for the handoff. |
| [E9024 - Tool call inside a pure function](E9024.md) | E9024 - Tool call inside a pure function | A pure function calls a tool. |
| [E9025 - Guardrail pattern is not a valid glob](E9025.md) | E9025 - Guardrail pattern is not a valid glob | A policy pattern is not a valid glob. |
| [W1001 - Unused variable](W1001.md) | W1001 - Unused variable | A binding is never read. |
| [W1002 - Unused import](W1002.md) | W1002 - Unused import | An imported item is never used. |
| [W1003 - Unused function](W1003.md) | W1003 - Unused function | A private function is never called. |
| [W1004 - Unused parameter](W1004.md) | W1004 - Unused parameter | A parameter is never used. |
| [W1005 - Unreachable code](W1005.md) | W1005 - Unreachable code | Statements follow a return, throw or panic. |
| [W1006 - Unreachable match arm](W1006.md) | W1006 - Unreachable match arm | An earlier arm already covers this pattern. |
| [W1007 - Shadowed variable](W1007.md) | W1007 - Shadowed variable | An inner binding hides an outer one. |
| [W1008 - Binding never mutated; use let](W1008.md) | W1008 - Binding never mutated; use let | A mut binding is never written. |
| [W1009 - Value is mutated but never read](W1009.md) | W1009 - Value is mutated but never read | A binding is written but never used after. |
| [W1010 - Redundant else after return](W1010.md) | W1010 - Redundant else after return | An else follows a block that always returns. |
| [W1011 - Deeply nested if-let](W1011.md) | W1011 - Deeply nested if-let | Nested optional unwrapping is three levels deep. |
| [W1012 - Float compared with ==](W1012.md) | W1012 - Float compared with == | Floating point equality is unreliable. |
| [W1013 - Float used for money](W1013.md) | W1013 - Float used for money | A money value is stored in a float. |
| [W1014 - Integer division result used as float](W1014.md) | W1014 - Integer division result used as float | An integer division is converted to float after the division. |
| [W1015 - Lossy cast from int to float](W1015.md) | W1015 - Lossy cast from int to float | The integer may exceed the exact float range. |
| [W1016 - String concatenation in a loop](W1016.md) | W1016 - String concatenation in a loop | A string is built by concatenation inside a loop. |
| [W1017 - Index loop over a list](W1017.md) | W1017 - Index loop over a list | A loop iterates by index where a for-in would do. |
| [W1018 - Lookup then insert on a map](W1018.md) | W1018 - Lookup then insert on a map | A map is checked and then inserted in two steps. |
| [W1019 - Unnecessary copy](W1019.md) | W1019 - Unnecessary copy | A value is cloned where a borrow would do. |
| [W1020 - Deep recursion without @tailcall](W1020.md) | W1020 - Deep recursion without @tailcall | A recursive function is not in tail position. |
| [W1021 - Blocking call inside an async function](W1021.md) | W1021 - Blocking call inside an async function | A blocking call is made on an async task. |
| [W1022 - Lock held across an await](W1022.md) | W1022 - Lock held across an await | A mutex is locked across a suspension point. |
| [W1023 - Unbounded channel](W1023.md) | W1023 - Unbounded channel | A channel is created with no capacity. |
| [W1024 - Select without a timeout](W1024.md) | W1024 - Select without a timeout | A select can wait forever. |
| [W1025 - Spawn without a task group](W1025.md) | W1025 - Spawn without a task group | A task is spawned outside a group. |
| [W1026 - Panic reachable from a public function](W1026.md) | W1026 - Panic reachable from a public function | A public function can panic. |
| [W1027 - Error value ignored](W1027.md) | W1027 - Error value ignored | A Result is discarded with let _ =. |
| [W1028 - Catch-all handler hides error types](W1028.md) | W1028 - Catch-all handler hides error types | A catch-all catches errors the code does not expect. |
| [W1029 - Contract is trivially true](W1029.md) | W1029 - Contract is trivially true | A requires or ensures clause is always true. |
| [W1030 - Contract refers to a side effect](W1030.md) | W1030 - Contract refers to a side effect | A contract clause calls an effectful function. |
| [W1031 - Unnecessary unsafe](W1031.md) | W1031 - Unnecessary unsafe | An unsafe block contains no unsafe operation. |
| [W1032 - Unsafe block without a safety comment](W1032.md) | W1032 - Unsafe block without a safety comment | An unsafe block has no // SAFETY: comment. |
| [W1033 - Extern call without an effect annotation](W1033.md) | W1033 - Extern call without an effect annotation | An extern call does not declare its effect. |
| [W1034 - Deprecated item used](W1034.md) | W1034 - Deprecated item used | The code uses an item marked deprecated. |
| [W1035 - Deprecated item without a replacement](W1035.md) | W1035 - Deprecated item without a replacement | A deprecated item names no replacement. |
| [W1036 - Attribute contradicts a lint directive](W1036.md) | W1036 - Attribute contradicts a lint directive | An @allow and an @warn apply to the same item. |
| [W1037 - Lint allow without a reason](W1037.md) | W1037 - Lint allow without a reason | An @allow has no justification comment. |
| [W1038 - Public item without a doc comment](W1038.md) | W1038 - Public item without a doc comment | A public item has no /// doc comment. |
| [W1039 - Doc comment link is broken](W1039.md) | W1039 - Doc comment link is broken | A doc comment link points to an item that does not exist. |
| [W1040 - Doc comment example does not compile](W1040.md) | W1040 - Doc comment example does not compile | A code block in a doc comment fails to compile. |
| [W1041 - Agent budget is likely too small](W1041.md) | W1041 - Agent budget is likely too small | The static token estimate is above the declared budget. |
| [W1042 - Prompt contains an unescaped user value](W1042.md) | W1042 - Prompt contains an unescaped user value | A prompt interpolates a value without escaping. |
| [W1043 - Context pack has a low-value item at the top](W1043.md) | W1043 - Context pack has a low-value item at the top | A low-rank item sits above a high-rank item. |
| [W1044 - Retry loop without a backoff](W1044.md) | W1044 - Retry loop without a backoff | A retry has no delay between attempts. |
| [W1045 - Tool has no declared error type](W1045.md) | W1045 - Tool has no declared error type | A tool signature has no error type. |
| [E4101 - Type mismatch in let binding: string to int](E4101.md) | E4101 - Type mismatch in let binding: string to int | A value of type string is used where int is required (assignment). |
| [E4102 - Type mismatch in return: string to int](E4102.md) | E4102 - Type mismatch in return: string to int | A value of type string is used where int is required (return). |
| [E4103 - Type mismatch in argument: string to int](E4103.md) | E4103 - Type mismatch in argument: string to int | A value of type string is used where int is required (argument). |
| [E4104 - Type mismatch in let binding: int to string](E4104.md) | E4104 - Type mismatch in let binding: int to string | A value of type int is used where string is required (assignment). |
| [E4105 - Type mismatch in return: int to string](E4105.md) | E4105 - Type mismatch in return: int to string | A value of type int is used where string is required (return). |
| [E4106 - Type mismatch in argument: int to string](E4106.md) | E4106 - Type mismatch in argument: int to string | A value of type int is used where string is required (argument). |
| [E4107 - Type mismatch in let binding: float to int](E4107.md) | E4107 - Type mismatch in let binding: float to int | A value of type float is used where int is required (assignment). |
| [E4108 - Type mismatch in return: float to int](E4108.md) | E4108 - Type mismatch in return: float to int | A value of type float is used where int is required (return). |
| [E4109 - Type mismatch in argument: float to int](E4109.md) | E4109 - Type mismatch in argument: float to int | A value of type float is used where int is required (argument). |
| [E4110 - Type mismatch in let binding: int to float](E4110.md) | E4110 - Type mismatch in let binding: int to float | A value of type int is used where float is required (assignment). |
| [E4111 - Type mismatch in return: int to float](E4111.md) | E4111 - Type mismatch in return: int to float | A value of type int is used where float is required (return). |
| [E4112 - Type mismatch in argument: int to float](E4112.md) | E4112 - Type mismatch in argument: int to float | A value of type int is used where float is required (argument). |
| [E4113 - Type mismatch in let binding: bool to int](E4113.md) | E4113 - Type mismatch in let binding: bool to int | A value of type bool is used where int is required (assignment). |
| [E4114 - Type mismatch in return: bool to int](E4114.md) | E4114 - Type mismatch in return: bool to int | A value of type bool is used where int is required (return). |
| [E4115 - Type mismatch in argument: bool to int](E4115.md) | E4115 - Type mismatch in argument: bool to int | A value of type bool is used where int is required (argument). |
| [E4116 - Type mismatch in let binding: int to bool](E4116.md) | E4116 - Type mismatch in let binding: int to bool | A value of type int is used where bool is required (assignment). |
| [E4117 - Type mismatch in return: int to bool](E4117.md) | E4117 - Type mismatch in return: int to bool | A value of type int is used where bool is required (return). |
| [E4118 - Type mismatch in argument: int to bool](E4118.md) | E4118 - Type mismatch in argument: int to bool | A value of type int is used where bool is required (argument). |
| [E4119 - Type mismatch in let binding: list[int] to string](E4119.md) | E4119 - Type mismatch in let binding: list[int] to string | A value of type list[int] is used where string is required (assignment). |
| [E4120 - Type mismatch in return: list[int] to string](E4120.md) | E4120 - Type mismatch in return: list[int] to string | A value of type list[int] is used where string is required (return). |
| [E4121 - Type mismatch in argument: list[int] to string](E4121.md) | E4121 - Type mismatch in argument: list[int] to string | A value of type list[int] is used where string is required (argument). |
| [E4122 - Type mismatch in let binding: string to list[int]](E4122.md) | E4122 - Type mismatch in let binding: string to list[int] | A value of type string is used where list[int] is required (assignment). |
| [E4123 - Type mismatch in return: string to list[int]](E4123.md) | E4123 - Type mismatch in return: string to list[int] | A value of type string is used where list[int] is required (return). |
| [E4124 - Type mismatch in argument: string to list[int]](E4124.md) | E4124 - Type mismatch in argument: string to list[int] | A value of type string is used where list[int] is required (argument). |
| [E4125 - Type mismatch in let binding: bytes to string](E4125.md) | E4125 - Type mismatch in let binding: bytes to string | A value of type bytes is used where string is required (assignment). |
| [E4126 - Type mismatch in return: bytes to string](E4126.md) | E4126 - Type mismatch in return: bytes to string | A value of type bytes is used where string is required (return). |
| [E4127 - Type mismatch in argument: bytes to string](E4127.md) | E4127 - Type mismatch in argument: bytes to string | A value of type bytes is used where string is required (argument). |
| [E4128 - Type mismatch in let binding: string to bytes](E4128.md) | E4128 - Type mismatch in let binding: string to bytes | A value of type string is used where bytes is required (assignment). |
| [E4129 - Type mismatch in return: string to bytes](E4129.md) | E4129 - Type mismatch in return: string to bytes | A value of type string is used where bytes is required (return). |
| [E4130 - Type mismatch in argument: string to bytes](E4130.md) | E4130 - Type mismatch in argument: string to bytes | A value of type string is used where bytes is required (argument). |

---

[Back to the master index](../../INDEX.md)
