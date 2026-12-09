import { supabase } from "./supabase.js";

// ==============================
// MYMODS - Homepage
// ==============================

// Project data from Supabase
let mods = [];

// DOM elements
const searchInput = document.getElementById("searchInput");
const modList = document.getElementById("modList");
const modCount = document.getElementById("modCount");
const emptyMessage = document.getElementById("emptyMessage");
// Login dialog elements
const homeSignInButton =
    document.getElementById("homeSignInButton");

const homeLoginDialog =
    document.getElementById("homeLoginDialog");

const closeLoginButton =
    document.getElementById("closeLoginButton");

const homeLoginForm =
    document.getElementById("homeLoginForm");

const homeLoginEmail =
    document.getElementById("homeLoginEmail");

const homeLoginPassword =
    document.getElementById("homeLoginPassword");

const homeLoginSubmit =
    document.getElementById("homeLoginSubmit");

const homeLoginMessage =
    document.getElementById("homeLoginMessage");

const loginTab = document.getElementById("loginTab");
const signupTab = document.getElementById("signupTab");

const authTitle = document.getElementById("authTitle");
const authDescription =
    document.getElementById("authDescription");

const usernameInput =
    document.getElementById("homeLoginUsername");

const usernameLabel =
    document.getElementById("usernameLabel");

const forgotPasswordButton =
    document.getElementById("forgotPasswordButton");

let authMode = "login";

function setAuthMode(mode) {
    authMode = mode;

    const isSignup = mode === "signup";

    authTitle.textContent =
        isSignup ? "Create an account" : "Welcome back";

    authDescription.textContent =
        isSignup
            ? "Join the MYMODS community."
            : "Sign in to your MYMODS account.";

    usernameInput.hidden = !isSignup;
    usernameLabel.hidden = !isSignup;
    forgotPasswordButton.hidden = isSignup;
    usernameInput.required = isSignup;

    homeLoginSubmit.textContent =
        isSignup ? "Sign up" : "Log in";

    loginTab.classList.toggle("active", !isSignup);
    signupTab.classList.toggle("active", isSignup);

    homeLoginMessage.textContent = "";
}

forgotPasswordButton.addEventListener("click", async () => {
    const email = homeLoginEmail.value.trim();

    if (!email) {
        homeLoginMessage.textContent =
            "Please enter your email first.";
        homeLoginEmail.focus();
        return;
    }

    forgotPasswordButton.disabled = true;
    homeLoginMessage.textContent = "Sending recovery email...";

    try {
        const { error } = await supabase.auth
            .resetPasswordForEmail(email, {
                redirectTo:
                    `${window.location.origin}/MYMODS/reset-password.html`
            });

        if (error) {
            throw error;
        }

        homeLoginMessage.textContent =
            "If an account matches that email, a password reset link will be sent.";

    } catch (error) {
        console.error("Password recovery failed:", error);

        homeLoginMessage.textContent =
            "Unable to send the recovery email. Please try again later.";
    } finally {
        forgotPasswordButton.disabled = false;
    }
});

loginTab.addEventListener("click", () => {
    setAuthMode("login");
});

signupTab.addEventListener("click", () => {
    setAuthMode("signup");
});

// Get public icon URL
function getIconUrl(iconPath) {
    if (!iconPath) return null;

    const { data } = supabase.storage
        .from("mod-icons")
        .getPublicUrl(iconPath);

    return data.publicUrl;
}

// Open login dialog
homeSignInButton.addEventListener("click", () => {
    homeLoginMessage.textContent = "";
    homeLoginDialog.showModal();
});

// Close login dialog
closeLoginButton.addEventListener("click", () => {
    homeLoginDialog.close();
});

// Close when clicking outside the dialog
homeLoginDialog.addEventListener("click", (event) => {
    if (event.target === homeLoginDialog) {
        homeLoginDialog.close();
    }
});

// Handle homepage login
homeLoginForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    homeLoginSubmit.disabled = true;
    homeLoginMessage.textContent = "";

    try {
        const email = homeLoginEmail.value.trim();
        const password = homeLoginPassword.value;

        if (authMode === "signup") {
            const username = usernameInput.value.trim();

            const { error } = await supabase.auth.signUp({
                email,
                password,
                options: {
                    emailRedirectTo:
                        `${window.location.origin}/MYMODS/`,
                    data: {
                        username,
                        display_name: username
                    }
                }
            });

            if (error) throw error;

            homeLoginMessage.textContent =
                "Account created! Check your email if confirmation is required.";

        } else {
            const { data, error } =
                await supabase.auth.signInWithPassword({
                    email,
                    password
                });

            if (error) throw error;

            const { data: profile, error: profileError } =
                await supabase
                    .from("profiles")
                    .select("role")
                    .eq("id", data.user.id)
                    .maybeSingle();

            if (profileError) throw profileError;

            if (profile?.role === "admin") {
                window.location.href = "admin.html";
                return;
            }

            homeLoginMessage.textContent =
                "Successfully logged in! Welcome to MYMODS.";
        }

    } catch (error) {
        console.error("Authentication failed:", error);
        const message = error.message?.toLowerCase() || "";

        if (authMode === "login") {
            homeLoginMessage.textContent =
                "Invalid email or password.";
        } else if (
            message.includes("already registered") ||
            message.includes("already been registered")
        ) {
            homeLoginMessage.textContent =
                "This email may already be registered. Try logging in.";
        } else {
            homeLoginMessage.textContent =
                error.message || "Unable to create your account.";
        }
    } finally {
        homeLoginSubmit.disabled = false;
    }
});

// Render project cards
function renderMods(modsToRender) {
    modList.replaceChildren();

    modsToRender.forEach(mod => {
        const card = document.createElement("a");
        card.className = "mod-card";
        card.href = `mod.html?id=${encodeURIComponent(mod.id)}`;

        const icon = document.createElement("div");
        icon.className = "mod-icon";

        const iconUrl = getIconUrl(mod.icon_path);

        if (iconUrl) {
            const image = document.createElement("img");
            image.src = iconUrl;
            image.alt = `${mod.name} icon`;
            image.loading = "lazy";

            icon.appendChild(image);
        } else {
            icon.textContent = "📦";
        }

        const category = document.createElement("p");
        category.className = "mod-category";
        category.textContent = mod.category;

        const title = document.createElement("h3");
        title.className = "mod-title";
        title.textContent = mod.name;

        const description = document.createElement("p");
        description.className = "mod-description";
        description.textContent = mod.description;

        const linkText = document.createElement("span");
        linkText.className = "mod-link";
        linkText.textContent = "View details →";

        card.append(
            icon,
            category,
            title,
            description,
            linkText
        );

        modList.appendChild(card);
    });

    const count = modsToRender.length;

    modCount.textContent =
        `${count} ${count === 1 ? "project" : "projects"}`;

    emptyMessage.hidden = count !== 0;
}

// Search functionality
function searchMods() {
    const query = searchInput.value.trim().toLowerCase();

    const filteredMods = mods.filter(mod => {
        const searchableText = [
            mod.name,
            mod.category,
            mod.description
        ].join(" ").toLowerCase();

        return searchableText.includes(query);
    });

    renderMods(filteredMods);
}

// Load mods from Supabase
async function loadMods() {
    modList.textContent = "Loading projects...";

    const { data, error } = await supabase
        .from("mods")
        .select("id, name, category, description, icon_path")
        .eq("status", "published")
        .order("created_at", { ascending: false });

    if (error) {
        console.error("Failed to load mods:", error);

        modList.textContent =
            "Unable to load projects. Please try again later.";

        modCount.textContent = "Error";
        emptyMessage.hidden = true;
        return;
    }

    mods = data;
    searchMods();
}

// Listen for search input
searchInput.addEventListener("input", searchMods);

// Initial load
loadMods();

