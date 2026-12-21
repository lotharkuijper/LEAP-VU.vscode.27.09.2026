<!-- page 1 -->
# Chapter 3 Derivatives

## 3.3 Differentiation Rules

### The Product Rule

$$
\text{if } j(x) = f(x)g(x), \text{ then } j'(x) = f'(x)g(x) + g'(x)f(x).
$$

This means that the derivative of a product of two functions is the derivative of the first function times the second function plus the derivative of the second function times the first function.

**Proof**  
We begin by assuming that $f(x)$ and $g(x)$ are differentiable functions. At a key point in this proof we need to use the fact that, since $g(x)$ is differentiable, it is also continuous. In particular, we use the fact that since $g(x)$ is continuous,

$$
\lim_{h \to 0} g(x + h) = g(x).
$$

By applying the limit definition of the derivative to $j(x) = f(x)g(x)$, we obtain

$$
j'(x) = \lim_{h \to 0} \frac{f(x + h)g(x + h) - f(x)g(x)}{h}.
$$

By adding and subtracting $f(x)g(x + h)$ in the numerator, we have

$$
j'(x) = \lim_{h \to 0} \frac{f(x + h)g(x + h) - f(x)g(x + h) + f(x)g(x + h) - f(x)g(x)}{h}.
$$

After breaking apart this quotient and applying the sum law for limits, the derivative becomes

$$
j'(x) = \lim_{h \to 0} \left( \frac{f(x + h)g(x + h) - f(x)g(x + h)}{h} \right) + \lim_{h \to 0} \left( \frac{f(x)g(x + h) - f(x)g(x)}{h} \right).
$$

Rearranging, we obtain

$$
j'(x) = \lim_{h \to 0} \left( \frac{f(x + h) - f(x)}{h} \cdot g(x + h) \right) + \lim_{h \to 0} \left( \frac{g(x + h) - g(x)}{h} \cdot f(x) \right).
$$

By using the continuity of $g(x)$, the definition of the derivatives of $f(x)$ and $g(x)$, and applying the limit laws, we arrive at the product rule,

$$
j'(x) = f'(x)g(x) + g'(x)f(x).
$$

□

#### EXAMPLE 3.23

**Applying the Product Rule to Functions at a Point**  
For $j(x) = f(x)g(x)$, use the product rule to find $j'(2)$ if $f(2) = 3, f'(2) = -4, g(2) = 1$, and $g'(2) = 6$.

**Solution**  
Since $j(x) = f(x)g(x), j'(x) = f'(x)g(x) + g'(x)f(x)$, and hence

$$
j'(2) = f'(2)g(2) + g'(2)f(2) = (-4)(1) + (6)(3) = 14.
$$

#### EXAMPLE 3.24

**Applying the Product Rule to Binomials**  
For $j(x) = (x^2 + 2)(3x^3 - 5x)$, find $j'(x)$ by applying the product rule. Check the result by first finding the product and then differentiating.

**Solution**  
If we set $f(x) = x^2 + 2$ and $g(x) = 3x^3 - 5x$, then $f'(x) = 2x$ and $g'(x) = 9x^2 - 5$. Thus,

$$
j'(x) = f'(x)g(x) + g'(x)f(x) = (2x)(3x^3 - 5x) + (9x^2 - 5)(x^2 + 2).
$$

Simplifying, we have

$$
j'(x) = 15x^4 + 3x^2 - 10.
$$

To check, we see that $j(x) = 3x^5 + x^3 - 10x$ and, consequently, $j'(x) = 15x^4 + 3x^2 - 10$.

<!-- page 2 -->
#### 3.16

Use the product rule to obtain the derivative of $j(x)=2x^5\left(4x^2+x\right)$.

### The Quotient Rule

Having developed and practiced the product rule, we now consider differentiating quotients of functions. As we see in the following theorem, the derivative of the quotient is not the quotient of the derivatives; rather, it is the derivative of the function in the numerator times the function in the denominator minus the derivative of the function in the denominator times the function in the numerator, all divided by the square of the function in the denominator. In order to better grasp why we cannot simply take the quotient of the derivatives, keep in mind that

$$
\frac{d}{dx}\left(x^2\right)=2x,\text{ not }\frac{\frac{d}{dx}\left(x^3\right)}{\frac{d}{dx}(x)}=\frac{3x^2}{1}=3x^2.
$$

#### Theorem 3.6

**The Quotient Rule**

Let $f(x)$ and $g(x)$ be differentiable functions. Then

$$
\frac{d}{dx}\left(\frac{f(x)}{g(x)}\right)=\frac{\frac{d}{dx}(f(x))\cdot g(x)-\frac{d}{dx}(g(x))\cdot f(x)}{(g(x))^2}.
$$

That is,

$$
\text{if }j(x)=\frac{f(x)}{g(x)},\text{ then }j'(x)=\frac{f'(x)g(x)-g'(x)f(x)}{(g(x))^2}.
$$

The proof of the **quotient rule** is very similar to the proof of the product rule, so it is omitted here. Instead, we apply this new rule for finding derivatives in the next example.

#### EXAMPLE 3.25

**Applying the Quotient Rule**

Use the quotient rule to find the derivative of $k(x)=\frac{5x^2}{4x+3}$.

**Solution**

Let $f(x)=5x^2$ and $g(x)=4x+3$. Thus, $f'(x)=10x$ and $g'(x)=4$. Substituting into the quotient rule, we have

$$
k'(x)=\frac{f'(x)g(x)-g'(x)f(x)}{(g(x))^2}=\frac{10x(4x+3)-4(5x^2)}{(4x+3)^2}.
$$

Simplifying, we obtain

$$
k'(x)=\frac{20x^2+30x}{(4x+3)^2}.
$$

#### 3.17

Find the derivative of $h(x)=\frac{3x+1}{4x-3}$.

It is now possible to use the quotient rule to extend the power rule to find derivatives of functions of the form $x^k$ where $k$ is a negative integer.

#### Theorem 3.7

**Extended Power Rule**

If $k$ is a negative integer, then